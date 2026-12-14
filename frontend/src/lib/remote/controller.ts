// RemoteController: framework-agnostic state machine for the remote-control viewer.
// React subscribes to getSnapshot() via useSyncExternalStore; ScreenLoop/InputManager own heavy IO.
import { apiGet, apiPost } from './net';
import {
  EMPTY_POLL_DELAY_MS, RETRY_MAX_MS, RETRY_BASE_MS,
  describeRemoteError, normalizeDisplays, sessionFrom, sleep,
} from './shared';
import type {
  IntroKind, RemoteConnection, RemoteDeps, RemoteDisplay, RemotePhase, RemoteSnapshot, RemoteSession,
} from './shared';
import { ScreenLoop } from './screen';
import { InputManager } from './input';

export class RemoteController {
  readonly listeners = new Set<() => void>();
  private snapshot: RemoteSnapshot;
  phase: RemotePhase = 'closed';
  introKind: IntroKind = 'idle';
  enabled = true;
  session: RemoteSession | null = null;
  error = '';
  connection: RemoteConnection = { kind: 'connecting', text: '正在连接画面…' };
  displays: RemoteDisplay[] = [];
  displayBusy = false;
  pendingDisplayId = '';
  leaving = false;
  closing = false;
  closeAfterLeave = false;
  screenErrorShown = false;
  generation = 0;
  private requestPromise: Promise<any> | null = null;
  private loadStatusSeq = 0;
  private autoResumeChecked = false;
  private autoResumeBusy = false;
  private canvas: HTMLCanvasElement | null = null;
  readonly screen: ScreenLoop;
  readonly input: InputManager;
  private readonly deps: RemoteDeps;

  constructor(deps: RemoteDeps = {}) {
    this.deps = deps;
    this.screen = new ScreenLoop(this);
    this.input = new InputManager(this, this.screen);
    this.snapshot = this.makeSnapshot();
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): RemoteSnapshot => this.snapshot;
  private makeSnapshot(): RemoteSnapshot {
    return {
      phase: this.phase,
      introKind: this.introKind,
      enabled: this.enabled,
      session: this.session,
      error: this.error,
      connection: this.connection,
      displays: this.displays,
      displayBusy: this.displayBusy,
      pendingDisplayId: this.pendingDisplayId,
      leaving: this.leaving,
      hasFrame: this.screen.hasFrame,
    };
  }

  emit(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of Array.from(this.listeners)) listener();
  }
  notify(message: string, kind = 'info'): void {
    try { this.deps.notify?.(message, kind); } catch { /* notification failures never break remote control */ }
  }

  isOpen(): boolean { return this.phase !== 'closed'; }
  isControl(): boolean { return this.phase === 'session' && !!this.session && this.session.control === true; }
  isSession(): boolean { return this.phase === 'session' && this.isOpen(); }
  setError(message: string): void {
    const next = message || '';
    if (this.error === next) return;
    this.error = next;
    this.emit();
  }
  setConn(kind: RemoteConnection['kind'], text: string): void {
    if (this.connection.kind === kind && this.connection.text === text) return;
    this.connection = { kind, text };
    this.emit();
  }

  getWantedDisplay(): string {
    return this.displayBusy && this.pendingDisplayId ? this.pendingDisplayId : this.session && this.session.displayId ? this.session.displayId : '';
  }
  // ---------- canvas binding (called from React refs) ----------

  attachCanvas(canvas: HTMLCanvasElement | null): void {
    if (this.canvas === canvas) return;
    if (this.canvas) this.input.detachCanvas(this.canvas);
    this.canvas = canvas;
    if (canvas) this.input.attachCanvas(canvas);
  }
  getCanvas(): HTMLCanvasElement | null {
    if (this.canvas && this.canvas.isConnected) return this.canvas;
    const found = document.getElementById('remote-canvas');
    return found instanceof HTMLCanvasElement ? found : null;
  }

  focusCanvas(): void {
    window.requestAnimationFrame(() => {
      if (!this.isControl()) return;
      const canvas = this.getCanvas();
      try { canvas?.focus({ preventScroll: true }); } catch { /* ignore */ }
    });
  }
  // ---------- status / request flow ----------

  private applyStatus(payload: any): void {
    const data = payload && typeof payload === 'object' ? payload : {};
    if (Array.isArray(data.displays)) this.displays = normalizeDisplays(data.displays);
    const enabled = data.enabled === true;
    const sess = data.session && typeof data.session === 'object' ? data.session : null;
    this.enabled = enabled;
    if (data.host === true) {
      // 浏览器就运行在 Hub 主机上：不能让屏幕捕获/画布显示自己的镜像循环。
      this.session = null;
      this.phase = 'intro'; this.introKind = 'host'; this.error = ''; this.emit(); return;
    }
    if (sess) { this.startSession(sess); return; }
    if (!enabled) {
      this.phase = 'intro'; this.introKind = 'disabled'; this.error = ''; this.emit(); return;
    }
    if (data.passwordSet === false) {
      this.phase = 'intro'; this.introKind = 'no-password'; this.error = ''; this.emit(); return;
    }
    if (data.busy === true) {
      this.phase = 'intro'; this.introKind = 'busy'; this.error = ''; this.emit(); return;
    }
    this.phase = 'intro'; this.introKind = 'idle';
    this.emit();
  }

  private async loadStatus(opts: { keepError?: boolean } = {}): Promise<void> {
    const gen = this.generation;
    const seq = ++this.loadStatusSeq;
    if (!opts.keepError) { this.error = ''; this.emit(); }
    try {
      const payload = await apiGet('/status');
      if (seq !== this.loadStatusSeq || gen !== this.generation || !this.isOpen()) return;
      this.applyStatus(payload);
    } catch (error) {
      if (seq !== this.loadStatusSeq || gen !== this.generation || !this.isOpen()) return;
      const code = error && (error as { code?: string }).code;
      this.phase = 'intro';
      if (code === 'remote-disabled') { this.introKind = 'disabled'; this.error = ''; }
      else if (code === 'remote-unsupported') { this.introKind = 'unsupported'; this.error = ''; }
      else if (code === 'remote-self') { this.introKind = 'host'; this.error = ''; }
      else { this.introKind = 'error'; this.error = describeRemoteError(error); }
      this.emit();
    }
  }
  async openRemote(): Promise<void> {
    if (this.isOpen()) return;
    this.generation += 1;
    this.phase = 'loading';
    this.introKind = 'loading';
    this.session = null;
    this.error = '';
    this.leaving = false;
    this.closeAfterLeave = false;
    this.requestPromise = null;
    this.closing = false;
    this.screenErrorShown = false;
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    this.screen.reset();
    this.connection = { kind: 'connecting', text: '正在连接画面…' };
    this.emit();
    await this.loadStatus();
  }

  async recheck(): Promise<void> {
    if (this.phase === 'loading' || this.phase === 'requesting' || this.phase === 'session') return;
    this.phase = 'loading'; this.introKind = 'loading'; this.error = ''; this.emit();
    await this.loadStatus();
  }
  async requestControl(password: string): Promise<void> {
    if (this.phase !== 'intro' || this.introKind !== 'idle') return;
    const secret = String(password ?? '');
    if (!secret) { this.setError('请输入控制密码'); return; }
    this.phase = 'requesting'; this.error = ''; this.emit();
    const gen = this.generation;
    const pending = apiPost('/request', { password: secret });
    this.requestPromise = pending;
    try {
      const payload = await pending;
      if (this.requestPromise === pending) this.requestPromise = null;
      if (gen !== this.generation || !this.isOpen()) return;
      if (payload && payload.session) { this.startSession(payload.session); return; }
      await this.loadStatus();
    } catch (error) {
      if (this.requestPromise === pending) this.requestPromise = null;
      if (gen !== this.generation || !this.isOpen()) return;
      const code = error && (error as { code?: string }).code;
      this.phase = 'intro';
      if (code === 'remote-disabled') { this.introKind = 'disabled'; this.error = ''; }
      else if (code === 'remote-unsupported') { this.introKind = 'unsupported'; this.error = ''; }
      else if (code === 'remote-self') { this.introKind = 'host'; this.error = ''; }
      else if (code === 'remote-password-unset') { this.introKind = 'no-password'; this.error = ''; }
      else if (code === 'remote-busy') { this.introKind = 'busy'; this.error = ''; }
      else { this.introKind = 'idle'; this.error = describeRemoteError(error); }
      this.emit();
    }
  }

  // ---------- session lifecycle ----------

  startSession(sessionPayload: any): void {
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    this.screenErrorShown = false;
    this.displayBusy = false;
    this.pendingDisplayId = '';
    if (sessionPayload && Array.isArray(sessionPayload.displays)) this.displays = normalizeDisplays(sessionPayload.displays);
    this.session = sessionFrom(sessionPayload, null);
    if (!this.session.displayId && this.displays.length) {
      const primary = this.displays.find((display) => display.primary) || this.displays[0];
      this.session.displayId = primary.id;
    }
    this.phase = 'session';
    this.leaving = false;
    this.closeAfterLeave = false;
    this.error = '';
    this.screen.reset();
    this.connection = { kind: 'connecting', text: '正在连接画面…' };
    this.emit();
    this.screen.start();
    if (this.isControl()) this.focusCanvas();
  }
  endSessionWithError(message?: string): void {
    if (this.phase !== 'session') { this.setError(message || '远程会话已结束'); return; }
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    this.session = null;
    this.leaving = false;
    this.phase = 'intro';
    this.introKind = 'idle';
    this.screen.reset();
    this.setError(message || '远程会话已结束');
  }

  downgradeToWatch(): void {
    if (this.phase !== 'session') return;
    if (this.session) this.session.control = false;
    this.input.dropLocalInput();
    this.error = '当前仅可观看：电脑端没有授予键鼠控制权限。';
    this.emit();
    void this.syncControlFromStatus();
  }
  async syncControlFromStatus(): Promise<void> {
    const token = this.screen.token;
    const gen = this.generation;
    try {
      const payload = await apiGet('/status');
      if (token !== this.screen.token || gen !== this.generation || this.phase !== 'session') return;
      if (!payload || !payload.session) { this.endSessionWithError('远程会话已结束'); return; }
      if (Array.isArray(payload.session.displays)) this.displays = normalizeDisplays(payload.session.displays);
      else if (Array.isArray(payload.displays)) this.displays = normalizeDisplays(payload.displays);
      this.session = sessionFrom(payload.session, this.session);
      this.emit();
      if (this.isControl()) this.focusCanvas();
    } catch { /* keep current state; screen loop notices if the session ended */ }
  }

  async switchDisplay(displayId: string): Promise<void> {
    if (this.phase !== 'session' || this.displayBusy) return;
    const targetId = String(displayId ?? '');
    const previousId = this.session && this.session.displayId ? this.session.displayId : '';
    if (!targetId || targetId === previousId || !this.displays.some((display) => display.id === targetId)) {
      this.emit(); return;
    }
    const gen = this.generation;
    const token = this.screen.token;
    this.displayBusy = true;
    this.pendingDisplayId = targetId;
    this.error = '';
    this.emit();
    this.input.releaseAll();
    await this.input.waitQuiet(400);
    if (gen !== this.generation || token !== this.screen.token || this.phase !== 'session') {
      if (gen === this.generation) { this.displayBusy = false; this.pendingDisplayId = ''; this.emit(); }
      return;
    }
    try {
      const payload = await apiPost('/display', { displayId: targetId });
      if (gen !== this.generation || token !== this.screen.token || this.phase !== 'session') return;
      if (payload && Array.isArray(payload.displays)) this.displays = normalizeDisplays(payload.displays);
      if (payload && payload.session && typeof payload.session === 'object') {
        if (Array.isArray(payload.session.displays)) this.displays = normalizeDisplays(payload.session.displays);
        this.session = sessionFrom(payload.session, this.session);
      } else if (this.session) {
        this.session.displayId = targetId;
      }
      this.connection = { kind: 'connecting', text: '正在切换屏幕…' };
    } catch (error) {
      if (gen !== this.generation || token !== this.screen.token || this.phase !== 'session') return;
      if (this.session) this.session.displayId = previousId;
      this.error = '切换屏幕失败：' + describeRemoteError(error);
      void this.syncControlFromStatus();
    } finally {
      if (gen === this.generation) { this.displayBusy = false; this.pendingDisplayId = ''; this.emit(); }
    }
  }
  async disconnectCurrent(): Promise<void> {
    if (this.phase !== 'session' || this.leaving) return;
    const gen = this.generation;
    this.leaving = true; this.closeAfterLeave = false; this.error = ''; this.emit();
    this.input.releaseAll();
    await this.input.waitQuiet(400);
    if (gen !== this.generation || !this.isOpen()) return;
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    let failure = '';
    let failureCode = '';
    try { await apiPost('/leave', {}); } catch (error) {
      failure = describeRemoteError(error);
      failureCode = error && typeof (error as { code?: string }).code === 'string' ? (error as { code?: string }).code as string : '';
    }
    if (gen !== this.generation || !this.isOpen()) return;
    this.leaving = false;
    if (failure) {
      if (failureCode === 'remote-not-active' || failureCode === 'remote-ended') {
        this.session = null; this.phase = 'intro'; this.introKind = 'idle';
        this.error = '远程会话已结束'; this.emit();
      } else {
        const previous = this.session;
        this.startSession(previous || { control: false });
        this.setError('断开失败：' + failure);
      }
      if (this.closeAfterLeave) {
        this.closeAfterLeave = false;
        this.notify('断开远程控制失败：' + failure, 'error');
        this.finishCloseDialog();
      }
      return;
    }
    this.session = null; this.phase = 'intro'; this.introKind = 'idle';
    this.screen.reset();
    this.connection = { kind: 'connecting', text: '正在连接画面…' };
    this.emit();
    if (this.closeAfterLeave) { this.closeAfterLeave = false; this.finishCloseDialog(); }
  }

  async requestClose(): Promise<void> {
    if (!this.isOpen()) return;
    if (this.closing) return;
    if (this.leaving) { this.closeAfterLeave = true; return; }
    this.closing = true;
    const gen = this.generation;
    const active = this.phase === 'session';
    const inFlight = this.phase === 'requesting';
    if (!active && !inFlight) { this.finishCloseDialog(); return; }
    if (active) {
      this.input.releaseAll();
      await this.input.waitQuiet(400);
      if (gen !== this.generation || !this.isOpen()) return;
    }
    if (this.requestPromise) {
      try { await this.requestPromise; } catch { /* continue to try leaving */ }
      if (gen !== this.generation || !this.isOpen()) return;
    }
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    try { await apiPost('/leave', {}); } catch (error) {
      this.notify('断开远程控制时出错：' + describeRemoteError(error), 'error');
    }
    if (gen !== this.generation || !this.isOpen()) return;
    this.finishCloseDialog();
  }
  finishCloseDialog(): void {
    this.screen.stop();
    this.input.clearInputQueue();
    this.input.resetInputState();
    this.generation += 1;
    this.requestPromise = null;
    this.closing = false;
    this.screenErrorShown = false;
    this.phase = 'closed';
    this.session = null;
    this.leaving = false;
    this.closeAfterLeave = false;
    this.error = '';
    this.displayBusy = false;
    this.pendingDisplayId = '';
    this.screen.reset();
    this.emit();
  }

  // ---------- auto resume / page lifecycle ----------
  async resumeIfActive(): Promise<void> {
    if (this.autoResumeChecked || this.autoResumeBusy) return;
    if (this.isOpen()) { this.autoResumeChecked = true; return; }
    this.autoResumeBusy = true;
    try {
      const payload = await apiGet('/status');
      this.autoResumeChecked = true;
      if (payload && payload.session && !this.isOpen()) await this.openRemote();
    } catch { /* network down; retry on next enter chat */ } finally { this.autoResumeBusy = false; }
  }

  releaseOnPageHide(): void {
    if (this.phase !== 'session' || !this.isControl()) return;
    try {
      fetch('/api/chat/remote/input', {
        method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ events: [{ t: 'r' }] }),
      }).catch(() => {});
    } catch { /* ignore */ }
  }
}
export { EMPTY_POLL_DELAY_MS, RETRY_MAX_MS, RETRY_BASE_MS, sleep };