// ScreenLoop: long-poll frames, decode/draw canvas, pointer marker overlay.
import {
  EMPTY_POLL_DELAY_MS, ERROR_TEXT, NON_TERMINAL_SCREEN_ERRORS, RETRY_BASE_MS, RETRY_MAX_MS, sleep,
} from './shared';
import type { RemoteController } from './controller';
import { REMOTE_BASE } from './net';

interface DecodedFrame { source: CanvasImageSource & { width?: number; height?: number }; width: number; height: number; close(): void }

export class ScreenLoop {
  token = 0;
  private abort: AbortController | null = null;
  seq = 0;
  failures = 0;
  hasFrame = false;
  frameAspect = 16 / 9;
  pointer = { x: 0, y: 0, visible: false };
  private pointerFrame = 0;
  private backCanvas: HTMLCanvasElement;

  constructor(private readonly ctrl: RemoteController) {
    this.backCanvas = document.createElement('canvas');
    this.backCanvas.width = 1;
    this.backCanvas.height = 1;
  }

  reset(): void {
    this.hasFrame = false;
    this.frameAspect = 16 / 9;
    this.pointer.visible = false;
    if (this.pointerFrame) { window.cancelAnimationFrame(this.pointerFrame); this.pointerFrame = 0; }
    try {
      const canvas = this.ctrl.getCanvas();
      if (canvas) {
        canvas.width = 1; canvas.height = 1;
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, 1, 1);
      }
      this.backCanvas.width = 1;
      this.backCanvas.height = 1;
    } catch { /* ignore canvas reset failures */ }
    this.ctrl.emit();
  }

  stop(): void {
    this.token += 1;
    if (this.abort) { try { this.abort.abort(); } catch { /* ignore */ } this.abort = null; }
  }

  private retryDelay(failures: number): number {
    const n = Math.max(1, Math.min(4, failures || 1));
    return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * Math.pow(2, n - 1));
  }

  private isTerminalScreenError(code: string, status: number): boolean {
    if (code) return !NON_TERMINAL_SCREEN_ERRORS.has(code);
    if (status === 408 || status === 425 || status === 429) return false;
    return status >= 400 && status < 500;
  }

  private screenErrorText(code: string, status: number): string {
    if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
    if (code) return '无法获取画面（' + code + '）';
    return '无法获取画面（HTTP ' + status + '）';
  }

  private onScreenTransientFailure(code: string): void {
    this.failures += 1;
    this.ctrl.setConn('retrying', '画面中断，正在重试…');
    if (code === 'capture-failed') { this.ctrl.screenErrorShown = true; this.ctrl.setError('屏幕采集失败，正在重试…'); }
    else if (code === 'decode-failed') { this.ctrl.screenErrorShown = true; this.ctrl.setError('画面解码失败，正在重试…'); }
    else if (!this.ctrl.error) { this.ctrl.screenErrorShown = true; this.ctrl.setError('画面连接中断，正在重试…'); }
  }

  start(): void {
    const token = ++this.token;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    this.abort = controller;
    this.seq = 0;
    this.failures = 0;
    this.ctrl.setConn('connecting', '正在连接画面…');

    const run = async (): Promise<void> => {
      while (token === this.token && this.ctrl.phase === 'session' && this.ctrl.isOpen()) {
        let response: Response;
        try {
          const init: RequestInit = { credentials: 'same-origin', cache: 'no-store', headers: { accept: 'image/jpeg' } };
          if (controller) init.signal = controller.signal;
          response = await fetch(REMOTE_BASE + '/screen?after=' + encodeURIComponent(String(this.seq)), init);
        } catch {
          if (token !== this.token || this.ctrl.phase !== 'session') return;
          this.onScreenTransientFailure('');
          await sleep(this.retryDelay(this.failures));
          continue;
        }
        if (token !== this.token || this.ctrl.phase !== 'session') return;

        if (response.status === 204) {
          this.failures = 0;
          this.ctrl.setConn('online', this.hasFrame ? '画面已连接' : '画面已连接，等待新画面…');
          await sleep(EMPTY_POLL_DELAY_MS);
          continue;
        }

        const contentType = response.headers.get('content-type') || '';
        if (!response.ok || contentType.indexOf('image/') !== 0) {
          let code = '';
          try {
            const text = await response.text();
            if (text) { const data = JSON.parse(text); if (data && typeof data.error === 'string') code = data.error; }
          } catch { /* fall back to status code */ }
          if (token !== this.token || this.ctrl.phase !== 'session') return;
          if (this.isTerminalScreenError(code, response.status)) {
            this.ctrl.endSessionWithError(this.screenErrorText(code, response.status));
            return;
          }
          this.onScreenTransientFailure(code);
          await sleep(this.retryDelay(this.failures));
          continue;
        }

        const frameDisplay = response.headers.get('x-frame-display') || '';
        const wantedDisplay = this.ctrl.getWantedDisplay();
        if (frameDisplay && wantedDisplay && frameDisplay !== wantedDisplay) {
          const rawSeq = response.headers.get('x-frame-seq');
          const parsedSeq = rawSeq != null && rawSeq !== '' ? Number(rawSeq) : NaN;
          if (Number.isFinite(parsedSeq)) this.seq = parsedSeq;
          try { await response.arrayBuffer(); } catch { /* ignore stale frame */ }
          await sleep(0);
          continue;
        }

        let blob: Blob;
        try { blob = await response.blob(); } catch {
          if (token !== this.token || this.ctrl.phase !== 'session') return;
          this.onScreenTransientFailure('');
          await sleep(this.retryDelay(this.failures));
          continue;
        }

        let decoded: DecodedFrame | null = null;
        try { decoded = await this.decodeScreenBlob(blob); } catch { decoded = null; }
        if (token !== this.token || this.ctrl.phase !== 'session') { if (decoded) this.closeDecoded(decoded); return; }
        if (!decoded) {
          this.onScreenTransientFailure('decode-failed');
          await sleep(this.retryDelay(this.failures));
          continue;
        }
        try {
          this.drawFrame(decoded);
          const rawSeq = response.headers.get('x-frame-seq');
          const parsed = rawSeq != null && rawSeq !== '' ? Number(rawSeq) : NaN;
          if (Number.isFinite(parsed)) this.seq = parsed;
          else this.seq += 1;
        } catch {
          this.closeDecoded(decoded);
          this.onScreenTransientFailure('decode-failed');
          await sleep(this.retryDelay(this.failures));
          continue;
        }
        this.closeDecoded(decoded);
        this.failures = 0;
        this.hasFrame = true;
        if (this.ctrl.screenErrorShown) { this.ctrl.screenErrorShown = false; this.ctrl.error = ''; }
        this.ctrl.setConn('online', '画面已连接');
        this.ctrl.emit();
        await sleep(0);
      }
    };

    run().catch((error) => {
      if (token === this.token && this.ctrl.phase === 'session') {
        console.warn('[lan-chat] 远程画面循环异常：', error);
        this.ctrl.endSessionWithError('画面显示出现异常，远程会话已结束。');
      }
    });
  }

  private async decodeScreenBlob(blob: Blob): Promise<DecodedFrame> {
    if (typeof createImageBitmap === 'function') {
      let bitmap: ImageBitmap | null = null;
      try { bitmap = await createImageBitmap(blob); } catch { bitmap = null; }
      if (bitmap && bitmap.width && bitmap.height) {
        const bmp = bitmap;
        return {
          source: bmp, width: bmp.width, height: bmp.height,
          close() { try { if (typeof bmp.close === 'function') bmp.close(); } catch { /* ignore */ } },
        };
      }
      if (bitmap && typeof bitmap.close === 'function') { try { bitmap.close(); } catch { /* ignore */ } }
    }
    if (typeof Image === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      return await new Promise<DecodedFrame>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve({
          source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height,
          close() { URL.revokeObjectURL(url); },
        });
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画面解码失败')); };
        img.src = url;
      });
    }
    throw new Error('当前浏览器不支持解码画面');
  }

  private closeDecoded(decoded: DecodedFrame | null): void {
    if (!decoded) return;
    try { decoded.close(); } catch { /* ignore */ }
  }

  private drawFrame(decoded: DecodedFrame): void {
    const w = Math.max(1, Math.floor(decoded.width) || 1);
    const h = Math.max(1, Math.floor(decoded.height) || 1);
    const canvas = this.ctrl.getCanvas();
    if (canvas) {
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(decoded.source, 0, 0, w, h);
    }
    this.frameAspect = w / h;
    if (this.backCanvas.width !== w || this.backCanvas.height !== h) {
      this.backCanvas.width = w; this.backCanvas.height = h;
    }
    const backCtx = this.backCanvas.getContext('2d');
    if (backCtx && canvas) backCtx.drawImage(canvas, 0, 0);
    this.drawPointerMarker();
  }

  schedulePointerRedraw(): void {
    if (this.pointerFrame) return;
    this.pointerFrame = window.requestAnimationFrame(() => {
      this.pointerFrame = 0;
      this.redrawPointerLayer();
    });
  }

  private redrawPointerLayer(): void {
    if (!this.hasFrame) return;
    const canvas = this.ctrl.getCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width; const h = canvas.height;
    if (w <= 1 || h <= 1) return;
    const backCtx = this.backCanvas.getContext('2d');
    try {
      ctx.drawImage(this.backCanvas, 0, 0);
      this.drawPointerMarker();
    } catch { /* ignore single redraw failures */ }
  }

  private drawPointerMarker(): void {
    if (!this.pointer.visible) return;
    const canvas = this.ctrl.getCanvas();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width; const h = canvas.height;
    if (w <= 1 || h <= 1) return;
    const px = this.pointer.x * w;
    const py = this.pointer.y * h;
    const r = Math.max(7, Math.min(26, Math.min(w, h) * 0.022));
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(3, r * 0.5); ctx.strokeStyle = 'rgba(5, 13, 22, 0.62)'; ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(1.5, r * 0.22); ctx.strokeStyle = '#f8fffc'; ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, Math.max(2, r * 0.28), 0, Math.PI * 2);
    ctx.fillStyle = '#2dd4bf'; ctx.fill();
    ctx.restore();
  }
}
