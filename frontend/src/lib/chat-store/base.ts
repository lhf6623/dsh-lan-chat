// ChatStore core: state container + connection lifecycle. UI reads it through useSyncExternalStore.
import * as store from '../db.js';
import { ChatStream, describeError, getState, joinRoom } from '../api.js';
import { FileTransferManager } from '../rtc/index.js';
import { DEFAULT_MAX_IMAGE_BYTES } from '../attachments.js';
import {
  CLEARED_KEY, DEFAULT_MAX_FILE, MAX_TEXT, NAME_KEY, cleanName, normalizeClient, roomLabel,
} from '../normalize';
import type { ChatClient, ChatItem, ChatSnapshot, ChatToast, DraftImage, FileItem, TimelineOptions } from '../chat-types';

function readStoredName(): string {
  try { const value = localStorage.getItem(NAME_KEY); return typeof value === 'string' ? value.trim() : ''; } catch { return ''; }
}
function readClearedAt(): number {
  try { const value = Number(localStorage.getItem(CLEARED_KEY)); return Number.isFinite(value) && value > 0 ? value : 0; } catch { return 0; }
}
export function storeName(name: string): void { try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode */ } }
export function storeClearedAt(value: number): void { try { localStorage.setItem(CLEARED_KEY, String(value)); } catch { /* ignore */ } }

export interface ChatStoreBase {
  addTimelineItems(rawItems: unknown[], options?: TimelineOptions): number;
  loadLocalHistory(): Promise<void>;
  createRtc(): void;
  handleRtcNew(record: Record<string, unknown>): void;
  handleRtcUpdate(record: Record<string, unknown>): void;
}

export class ChatStoreBase {
  protected readonly listeners = new Set<() => void>();
  protected snapshot!: ChatSnapshot;
  protected name: string = readStoredName();
  protected self: { id: string; name: string } | null = null;
  protected room: unknown = null;
  protected clients: ChatClient[] = [];
  protected limits = { maxMessageChars: MAX_TEXT, maxFileBytes: DEFAULT_MAX_FILE, maxImageBytes: DEFAULT_MAX_IMAGE_BYTES };
  protected ice: { stunPort: number } = { stunPort: 0 };
  protected timeline: ChatItem[] = [];
  protected items = new Map<string, ChatItem>();
  protected fileStatusPersisted = new Map<string, string>();
  protected stream: any = null;
  protected rtc: any = null;
  protected sessionLost = false;
  protected rejoinInFlight = false;
  protected joining = false;
  protected sending = false;
  protected draftImages: DraftImage[] = [];
  protected draftImagesReading = 0;
  protected draftSeq = 0;
  protected fileTarget = 'all';
  protected clearedAt = readClearedAt();
  protected dbWarned = false;
  protected appVisible = false;
  protected gateBusy = false;
  protected gateLabel = '';
  protected gateError = '';
  protected conn = { state: 'connecting', text: '正在连接…' };
  protected peopleOpen = false;
  protected renameOpen = false;
  protected renameBusy = false;
  protected renameError = '';
  protected dropActive = false;
  protected toasts: ChatToast[] = [];
  protected scrollSignal = 0;
  private refreshTimer: number | null = null;
  private verifyInFlight = false;
  private toastSeq = 0;

  constructor() {
    this.snapshot = this.buildSnapshot();
    this.createRtc();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ChatSnapshot => this.snapshot;

  protected buildSnapshot(): ChatSnapshot {
    return {
      name: this.name,
      self: this.self,
      room: this.room,
      clients: this.clients,
      limits: this.limits,
      timeline: this.timeline,
      appVisible: this.appVisible,
      gateBusy: this.gateBusy,
      gateLabel: this.gateLabel,
      gateError: this.gateError,
      conn: this.conn,
      sending: this.sending,
      draftImages: this.draftImages,
      draftImagesReading: this.draftImagesReading > 0,
      fileTarget: this.fileTarget,
      peopleOpen: this.peopleOpen,
      renameOpen: this.renameOpen,
      renameBusy: this.renameBusy,
      renameError: this.renameError,
      dropActive: this.dropActive,
      toasts: this.toasts,
      scrollSignal: this.scrollSignal,
    };
  }

  protected emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of Array.from(this.listeners)) listener();
  }

  // ---------- generic UI helpers ----------

  notify(message: string, kind = 'info'): void { this.toast(message, kind); }

  protected toast(message: string, kind = 'info'): void {
    this.toastSeq += 1;
    const id = 'toast-' + this.toastSeq;
    this.toasts = [...this.toasts, { id, message: String(message == null ? '' : message), kind }].slice(-4);
    this.emit();
    window.setTimeout(() => {
      this.toasts = this.toasts.filter((item) => item.id !== id);
      this.emit();
    }, kind === 'error' ? 6500 : 4200);
  }

  protected setConn(kind: string, text: string): void {
    this.conn = { state: kind, text };
    this.emit();
  }

  protected setGateError(message: string): void { this.gateError = message || ''; this.emit(); }

  protected reportDbError(error: unknown): void {
    if (this.dbWarned) return;
    this.dbWarned = true;
    console.warn('[lan-chat] 本地记录不可用：', error);
    this.toast('本机记录不可用（可能是隐私模式），聊天仍可继续', 'warn');
  }

  protected updateRoomTitle(): void {
    const label = roomLabel(this.room);
    document.title = label === '局域网聊天' ? label : label + ' · 局域网聊天';
  }

  protected getMaxMessageChars(): number { return this.limits.maxMessageChars || MAX_TEXT; }
  protected getMaxFileBytes(): number { return this.limits.maxFileBytes || DEFAULT_MAX_FILE; }
  protected getMaxImageBytes(): number { return this.limits.maxImageBytes || DEFAULT_MAX_IMAGE_BYTES; }

  protected getIceServers(): Array<{ urls: string }> {
    const port = Number(this.ice && this.ice.stunPort);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return [];
    const host = location.hostname;
    if (!host || host.includes(':')) return [];
    return [{ urls: 'stun:' + host + ':' + port }];
  }

  protected updateLimits(snapshot: any): void {
    if (!snapshot || !snapshot.limits || typeof snapshot.limits !== 'object') return;
    const maxChars = Number(snapshot.limits.maxMessageChars);
    const maxFile = Number(snapshot.limits.maxFileBytes);
    const maxImage = Number(snapshot.limits.maxImageBytes);
    if (Number.isFinite(maxChars) && maxChars > 0) this.limits.maxMessageChars = Math.floor(maxChars);
    if (Number.isFinite(maxFile) && maxFile > 0) this.limits.maxFileBytes = Math.floor(maxFile);
    if (Number.isFinite(maxImage) && maxImage > 0) this.limits.maxImageBytes = Math.floor(maxImage);
  }

  protected fixFileTarget(): void {
    if (!this.fileTarget || this.fileTarget === 'all') { this.fileTarget = 'all'; return; }
    if (!this.clients.some((client) => client.id === this.fileTarget && client.id !== (this.self && this.self.id))) this.fileTarget = 'all';
  }

  protected applySnapshot(snapshot: any, options: { merge?: boolean } = {}): void {
    if (!snapshot) return;
    this.updateLimits(snapshot);
    if (snapshot.ice && typeof snapshot.ice === 'object') {
      const stunPort = Number(snapshot.ice.stunPort);
      this.ice = { stunPort: Number.isInteger(stunPort) && stunPort > 0 && stunPort < 65536 ? stunPort : 0 };
    }
    if (snapshot.room) { this.room = snapshot.room; this.updateRoomTitle(); }
    if (snapshot.self && snapshot.self.id != null) {
      const name = typeof snapshot.self.name === 'string' && snapshot.self.name.trim()
        ? snapshot.self.name.trim().slice(0, 48) : this.name;
      this.self = { id: String(snapshot.self.id), name };
      if (name) { this.name = name; storeName(name); }
    }
    if (Array.isArray(snapshot.clients)) {
      this.clients = snapshot.clients.map(normalizeClient).filter((client: ChatClient | null): client is ChatClient => !!client && client.online);
    }
    this.fixFileTarget();
    if (Array.isArray(snapshot.messages) && options.merge !== false) {
      this.addTimelineItems(snapshot.messages, { persist: true, history: true });
    }
    this.emit();
  }

  protected enterChat(): void {
    const firstShow = !this.appVisible;
    this.appVisible = true;
    this.scrollSignal += 1;
    this.updateRoomTitle();
    this.emit();
    if (firstShow) void this.loadRemoteResume?.();
  }

  // Set by the React layer so enterChat can resume a pre-existing remote session.
  onEnterChat: (() => void) | null = null;
  protected loadRemoteResume(): Promise<void> { try { this.onEnterChat?.(); } catch { /* ignore */ } return Promise.resolve(); }

  // ---------- join / SSE / recovery ----------

  async joinWithName(rawName: string): Promise<any> {
    const name = cleanName(rawName);
    const snapshot = await joinRoom(name);
    if (!snapshot.self || snapshot.self.id == null) throw new Error('服务器没有返回身份');
    this.name = name; storeName(name);
    this.sessionLost = false;
    this.applySnapshot(snapshot, { merge: true });
    this.enterChat();
    this.setConn('connecting', '正在建立实时消息连接…');
    this.startStream();
    return snapshot;
  }

  async submitGate(rawName: string): Promise<void> {
    if (this.joining) return;
    this.setGateError('');
    this.joining = true;
    this.gateBusy = true; this.gateLabel = '正在加入…'; this.emit();
    try {
      await this.joinWithName(rawName);
    } catch (error) {
      this.gateError = describeError(error);
    } finally {
      this.joining = false;
      this.gateBusy = false; this.gateLabel = ''; this.emit();
    }
  }

  protected startStream(): void {
    if (this.stream) { this.stream.stop(); this.stream = null; }
    const stream = new ChatStream({
      onStatus: (status: string) => {
        if (status === 'online') { if (this.self) this.setConn('online', '已连接'); }
        else if (status === 'connecting') this.setConn('connecting', '正在连接实时消息…');
        else if (status === 'offline') this.setConn('offline', '连接已断开，正在重连…');
      },
      onOpen: () => { if (this.self) this.setConn('online', '已连接'); },
      onReady: (snapshot: any) => {
        if (snapshot.self) {
          this.sessionLost = false;
          this.applySnapshot(snapshot, { merge: true });
          this.enterChat();
          this.setConn('online', '已连接');
        } else {
          this.sessionLost = true;
          void this.ensureRejoin();
        }
      },
      onMessage: (raw: any) => {
        if (raw) this.addTimelineItems([raw], { persist: true });
      },
      onPresence: (clients: any[]) => {
        if (Array.isArray(clients)) {
          this.clients = clients.map(normalizeClient).filter((client: ChatClient | null): client is ChatClient => !!client && client.online);
          this.fixFileTarget();
          this.emit();
        } else void this.refreshState();
      },
      onSignal: (fromId: string, data: any, fromName: string) => { if (this.rtc) this.rtc.handleSignal(fromId, data, fromName); },
      onRoom: (room: any) => { if (room) { this.room = room; this.updateRoomTitle(); this.emit(); } },
      onError: (message: string) => this.toast(message, 'error'),
      onRetry: (attempt: number, wait: number) => {
        const seconds = Math.max(1, Math.round(wait / 1000));
        this.setConn('offline', '连接已断开，' + seconds + ' 秒后重连（第 ' + attempt + ' 次）');
        void this.verifySession();
      },
    });
    this.stream = stream;
    stream.start();
  }

  protected async verifySession(): Promise<void> {
    if (this.verifyInFlight || !this.name) return;
    this.verifyInFlight = true;
    try {
      const snapshot = await getState();
      if (snapshot.self) {
        this.applySnapshot(snapshot, { merge: true });
        this.enterChat();
        return;
      }
      this.sessionLost = true;
      await this.ensureRejoin();
    } catch { /* not reachable yet, SSE backs off */ } finally { this.verifyInFlight = false; }
  }

  protected refreshState(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = window.setTimeout(async () => {
      this.refreshTimer = null;
      try {
        const snapshot = await getState();
        if (snapshot.self) this.applySnapshot(snapshot, { merge: false });
        else if (!this.sessionLost) { this.sessionLost = true; void this.ensureRejoin(); }
      } catch { /* SSE will reconnect by itself */ }
    }, 500);
  }

  protected async ensureRejoin(): Promise<void> {
    if (this.rejoinInFlight || !this.name) return;
    this.rejoinInFlight = true;
    this.setConn('connecting', '身份已失效，正在重新加入…');
    try {
      await this.joinWithName(this.name);
      this.toast('已重新加入聊天', 'success');
    } catch (error) {
      this.toast('重新加入失败：' + describeError(error), 'error');
      this.setConn('offline', '重新加入失败，稍后重试…');
      window.setTimeout(() => { if (this.sessionLost) void this.ensureRejoin(); }, 5000);
    } finally { this.rejoinInFlight = false; }
  }

  // ---------- boot ----------

  async boot(): Promise<void> {
    this.updateRoomTitle();
    this.emit();
    await this.loadLocalHistory();
    if (!this.name) { this.gateBusy = false; this.emit(); return; }
    this.gateBusy = true; this.gateLabel = '正在连接…'; this.emit();
    try {
      const snapshot = await getState();
      if (snapshot.self) {
        this.applySnapshot(snapshot, { merge: true });
        this.enterChat();
        this.setConn('connecting', '正在建立实时消息连接…');
        this.startStream();
      } else {
        this.gateBusy = false; this.gateLabel = '';
        await this.joinWithName(this.name);
      }
    } catch (error) {
      this.gateBusy = false; this.gateLabel = '';
      this.gateError = describeError(error);
      this.emit();
    }
  }

  // ---------- cross-component actions ----------

  setPeopleOpen(open: boolean): void { this.peopleOpen = open; this.emit(); }
  setRenameOpen(open: boolean): void {
    this.renameOpen = open;
    if (open) { this.renameError = ''; this.peopleOpen = false; }
    this.emit();
  }
  setDropActive(active: boolean): void { if (this.dropActive !== active) { this.dropActive = active; this.emit(); } }
  setFileTarget(target: string): void { this.fileTarget = target || 'all'; this.emit(); }
  setRenameError(message: string): void { this.renameError = message; this.emit(); }
  reconnectNow(): void { if (this.stream) this.stream.reconnectNow(); }
  reconnectIfNeeded(): void { if (this.stream && !this.stream.isOpen) this.stream.reconnectNow(); }
  setOfflineNotice(text = '网络已断开，等待恢复…'): void { this.setConn('offline', text); }
  setOnlineNotice(): void { this.setConn('connecting', '网络已恢复，正在重连…'); this.reconnectNow(); }
  cancelAllTransfers(): void { if (this.rtc) this.rtc.cancelAll(); }
}
