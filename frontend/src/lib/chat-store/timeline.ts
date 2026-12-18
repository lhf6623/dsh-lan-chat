// ChatStore timeline + file-transfer actions (chat history, RTC integration).
import * as store from '../db.js';
import { sendSignal } from '../api.js';
import { FileTransferManager } from '../rtc/index.js';
import { formatBytes, safeFileName } from '../util.js';
import { imageExtensionForMime, isMessageImageFile, parseImageDataUrl, readImageAsDataUrl } from '../attachments.js';
import {
  MEMORY_WARN_BYTES, compareItems, fileItemFromRecord, hasFileSystemAccess, isActiveFileStatus,
  normalizeFile, normalizeMessage,
} from '../normalize';
import type { ChatItem, FileItem, TimelineOptions } from '../chat-types';
import { ChatStoreBase } from './base';

const FORCE_RELAY = (() => {
  try { return new URLSearchParams(location.search).has('relay'); } catch { return false; }
})();

export class ChatStoreTimeline extends ChatStoreBase {
  addTimelineItems(rawItems: unknown[], options: TimelineOptions = {}): number {
    if (!Array.isArray(rawItems) || rawItems.length === 0) return 0;
    const fresh: ChatItem[] = [];
    let repaired = false;
    for (const raw of rawItems) {
      const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null;
      let item = source && source.kind === 'file' ? normalizeFile(source) : normalizeMessage(source);
      if (!item) continue;
      if (options.history && this.clearedAt && item.at <= this.clearedAt) continue;
      const existing = this.items.get(item.id);
      if (existing) {
        if (existing.kind === 'file') continue;
        const sameText = existing.kind === 'text' && item.kind === 'text' && existing.text === item.text;
        if (sameText && Math.abs(existing.at - item.at) < 2000) continue;
        // 旧版页面收到图片消息时会把文本截断到 20000 字符并写入本地记录。
        // 收到服务器补发的完整 data URL 后原地升级，不再留一条 base64 文本气泡。
        if (existing.kind === 'text' && item.kind === 'text' && item.image
          && existing.text.length < item.text.length && item.text.startsWith(existing.text)) {
          const removed: string[] = [];
          const duplicateId = item.id + '#' + item.at;
          const duplicate = this.items.get(duplicateId);
          if (duplicate && duplicate.kind === 'text' && duplicate.text === item.text) {
            this.items.delete(duplicateId);
            this.timeline = this.timeline.filter((entry) => entry !== duplicate);
            removed.push(duplicateId);
          }
          Object.assign(existing, item, { id: existing.id, at: existing.at });
          this.timeline = [...this.timeline];
          if (options.persist) {
            store.saveMessages([existing]).catch((error: unknown) => this.reportDbError(error));
            if (removed.length) store.deleteMessages(removed).catch((error: unknown) => this.reportDbError(error));
          }
          repaired = true;
          continue;
        }
        item = Object.assign({}, item, { id: item.id + '#' + item.at }) as ChatItem;
        if (this.items.has(item.id)) continue;
      }
      this.items.set(item.id, item);
      fresh.push(item);
    }
    if (fresh.length === 0) {
      if (repaired) this.emit();
      return 0;
    }
    this.timeline = [...this.timeline, ...fresh].sort(compareItems);
    if (options.persist) {
      const texts = fresh.filter((item): item is Extract<ChatItem, { kind: 'text' }> => item.kind === 'text');
      if (texts.length) store.saveMessages(texts).catch((error: unknown) => this.reportDbError(error));
      for (const item of fresh) {
        if (item.kind !== 'file') continue;
        if (!this.fileStatusPersisted.has(item.id)) this.fileStatusPersisted.set(item.id, item.status);
        store.saveFile(item).catch((error: unknown) => this.reportDbError(error));
      }
    }
    if (options.forceScroll) this.scrollSignal += 1;
    this.emit();
    return fresh.length;
  }

  async loadLocalHistory(): Promise<void> {
    let messages: unknown[] = [];
    let files: unknown[] = [];
    try {
      const loaded = await Promise.all([store.loadMessages(), store.loadFiles()]);
      messages = loaded[0] as unknown[];
      files = loaded[1] as unknown[];
    } catch (error) {
      this.reportDbError(error);
      return;
    }
    const items: ChatItem[] = [];
    for (const raw of messages) { const item = normalizeMessage(raw); if (item) items.push(item); }
    for (const raw of files) {
      const item = normalizeFile(raw);
      if (!item) continue;
      if (isActiveFileStatus(item.status)) {
        item.status = 'failed';
        item.error = '页面刷新导致传输中断';
        store.saveFile(item).catch((error: unknown) => this.reportDbError(error));
      }
      this.fileStatusPersisted.set(item.id, item.status);
      items.push(item);
    }
    items.sort(compareItems);
    for (const item of items) {
      if (this.items.has(item.id)) continue;
      this.items.set(item.id, item);
      this.timeline.push(item);
    }
    this.timeline = [...this.timeline].sort(compareItems);
    this.emit();
  }

  // ---------- RTC wiring ----------

  createRtc(): void {
    this.rtc = new FileTransferManager({
      sendSignal: (to: string, data: unknown, options?: unknown) => sendSignal(to, data, options),
      getSelfId: () => (this.self && this.self.id ? this.self.id : ''),
      getSelfName: () => (this.self && this.self.name ? this.self.name : '我'),
      getPeerName: (id: string) => {
        const client = this.clients.find((entry) => entry.id === id);
        return client && client.name ? client.name : '同事';
      },
      getMaxFileBytes: () => this.getMaxFileBytes(),
      getIceServers: () => this.getIceServers(),
      onNew: (record: Record<string, unknown>) => this.handleRtcNew(record),
      onUpdate: (record: Record<string, unknown>) => this.handleRtcUpdate(record),
      onError: (message: string) => this.toast(message, 'warn'),
      onNotice: (message: string) => this.toast(message, 'warn'),
      forceRelay: FORCE_RELAY,
    });
  }

  handleRtcNew(record: Record<string, unknown>): void {
    const item = fileItemFromRecord(record, this.self);
    if (!item) return;
    const added = this.addTimelineItems([item], { persist: true });
    if (!added) return;
    this.fileStatusPersisted.set(item.id, item.status);
    if (item.direction === 'in' && item.status === 'offered') {
      this.toast('收到 ' + item.peerName + ' 的文件：' + item.name, 'info');
    }
  }

  handleRtcUpdate(record: Record<string, unknown>): void {
    const item = fileItemFromRecord(record, this.self);
    if (!item) return;
    const existing = this.items.get(item.id);
    if (!existing) { this.handleRtcNew(record); return; }
    if (existing.kind !== 'file') return;
    const before = existing.status;
    const beforeTransport = existing.transport;
    Object.assign(existing, item);
    if (this.fileStatusPersisted.get(existing.id) !== existing.status || beforeTransport !== existing.transport) {
      this.fileStatusPersisted.set(existing.id, existing.status);
      store.saveFile(existing).catch((error: unknown) => this.reportDbError(error));
      if (before !== existing.status) this.announceFileStatus(existing);
    }
    this.emit();
  }

  private announceFileStatus(item: FileItem): void {
    if (item.status === 'completed') {
      this.toast(item.direction === 'in' ? '文件已保存：' + item.name : '文件已发送：' + item.name, 'success');
    } else if (item.status === 'failed') {
      this.toast((item.direction === 'in' ? '接收失败：' : '发送失败：') + item.name + (item.error ? '（' + item.error + '）' : ''), 'error');
    } else if (item.status === 'rejected' && item.direction === 'out') {
      this.toast(item.peerName + ' 拒绝接收：' + item.name, 'warn');
    }
  }

  getFileTargets(): Array<{ id: string; name: string }> {
    const selfId = this.self ? this.self.id : '';
    const others = this.clients.filter((client) => client.id !== selfId);
    const value = this.fileTarget || 'all';
    if (!value || value === 'all') return others;
    const one = others.find((client) => client.id === value);
    return one ? [one] : [];
  }

  async onFileAction(transferId: string, action: string): Promise<void> {
    const rtc = this.rtc;
    if (!rtc) return;
    const record = rtc.get(transferId);
    if (!record) return;
    if (action === 'accept') {
      let handle: unknown = null;
      if (hasFileSystemAccess()) {
        try {
          handle = await (window as unknown as { showSaveFilePicker: (opts: { suggestedName: string }) => Promise<unknown> }).showSaveFilePicker({ suggestedName: safeFileName(record.name) });
        } catch (error) {
          if (error && (error as { name?: string }).name === 'AbortError') { this.toast('已取消选择保存位置', 'info'); return; }
          this.toast('无法使用文件保存对话框，将改为浏览器下载', 'warn');
        }
      }
      const accepted = await rtc.accept(transferId, { handle });
      if (!accepted) this.toast('接收失败，文件可能已经失效', 'error');
    } else if (action === 'reject') {
      rtc.reject(transferId);
    } else if (action === 'cancel') {
      rtc.cancel(transferId);
    }
  }

  removeDraftImage(id: string): void {
    if (this.sending) return;
    if (!this.draftImages.some((image) => image.id === id)) return;
    this.draftImages = this.draftImages.filter((image) => image.id !== id);
    this.emit();
  }

  // 图片选择、粘贴、拖放后只读取成 data URL 放进输入区；用户输入说明并点发送后才发出去。
  private async addImagesToDraft(files: File[]): Promise<void> {
    this.draftImagesReading += 1;
    this.emit();
    try {
      for (const file of files) {
        const maxImageBytes = this.getMaxImageBytes();
        if (file.size <= 0) { this.toast('图片是空文件，未添加：' + file.name, 'error'); continue; }
        if (file.size > maxImageBytes) {
          this.toast('图片超过 ' + formatBytes(maxImageBytes) + ' 上限，未添加：' + file.name, 'error');
          continue;
        }
        try {
          const dataUrl = await readImageAsDataUrl(file);
          const parsed = parseImageDataUrl(dataUrl);
          if (!parsed) throw new Error('image-read-failed');
          this.draftSeq += 1;
          this.draftImages = [...this.draftImages, {
            id: 'draft-' + Date.now().toString(36) + '-' + this.draftSeq,
            name: safeFileName(file.name || ('图片.' + imageExtensionForMime(parsed.mime))),
            mime: parsed.mime,
            dataUrl,
            bytes: parsed.bytes,
          }];
          this.emit();
        } catch {
          this.toast('图片读取失败，未添加：' + file.name, 'error');
        }
      }
    } finally {
      this.draftImagesReading = Math.max(0, this.draftImagesReading - 1);
      this.emit();
    }
  }

  async handleSelectedFiles(files: FileList | File[] | null): Promise<void> {
    const list = Array.from(files || []).filter((file) => file && typeof file.size === 'number');
    if (!list.length) return;
    if (!this.self) { this.toast('加入聊天后才能发送文件', 'warn'); return; }
    const images = list.filter(isMessageImageFile);
    const regularFiles = list.filter((file) => !isMessageImageFile(file));

    if (images.length) {
      if (this.sending) this.toast('正在发送消息，请稍后再添加图片', 'warn');
      else await this.addImagesToDraft(images);
    }
    if (!regularFiles.length) return;
    this.sendFileOffers(regularFiles);
  }

  private sendFileOffers(files: File[]): void {
    const list = files;
    if (!list.length) return;
    if (!this.rtc || !this.rtc.supported) { this.toast('当前浏览器不支持 WebRTC，无法直传文件', 'error'); return; }
    const maxBytes = this.getMaxFileBytes();
    const allowed: File[] = [];
    const rejected: string[] = [];
    for (const file of list) { if (file.size > maxBytes) rejected.push(file.name); else allowed.push(file); }
    if (rejected.length) this.toast('超过 ' + formatBytes(maxBytes) + ' 上限，未发送：' + rejected.join('、'), 'error');
    if (!allowed.length) return;
    const targets = this.getFileTargets();
    if (!targets.length) { this.toast('暂无其他在线成员，无法发送文件', 'warn'); return; }
    for (const file of allowed) { for (const target of targets) this.rtc.createOffer(file, target); }
    if (allowed.some((file) => file.size > MEMORY_WARN_BYTES)) this.toast('大文件在部分浏览器上接收时需要占用较多内存', 'warn');
    if (allowed.length === 1 && targets.length === 1) this.toast('已向 ' + targets[0].name + ' 发送文件报价', 'info');
    else this.toast('已发送 ' + allowed.length + ' 个文件报价（' + targets.length + ' 位接收者）', 'info');
  }
}
