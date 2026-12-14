// InputManager: pointer/keyboard/wheel capture, batching and /input delivery.
import { apiPost } from './net';
import { clamp01, describeRemoteError, round4, sleep, TERMINAL_INPUT_ERRORS } from './shared';
import type { RemoteController } from './controller';
import type { ScreenLoop } from './screen';

type InputEvent = Record<string, unknown>;
type Pt = { x: number; y: number; inside: boolean };

export class InputManager {
  private canvas: HTMLCanvasElement | null = null;
  private dragging = new Map<number, string>();
  private heldKeys = new Set<string>();
  private pending: InputEvent[] = [];
  private pendingMove: InputEvent | null = null;
  private flushTimer: number | null = null;
  private inputChain: Promise<any> = Promise.resolve();

  constructor(private readonly ctrl: RemoteController, private readonly screen: ScreenLoop) {}

  // ---------- canvas listeners ----------

  attachCanvas(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerCancel);
    canvas.addEventListener('pointerleave', this.onPointerLeave);
    canvas.addEventListener('lostpointercapture', this.onPointerCancel);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('keydown', this.onKeyDown);
    canvas.addEventListener('keyup', this.onKeyUp);
    canvas.addEventListener('blur', this.onCanvasBlur);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    canvas.addEventListener('dragstart', this.onDragStart);
  }

  detachCanvas(canvas: HTMLCanvasElement): void {
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    canvas.removeEventListener('pointermove', this.onPointerMove);
    canvas.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('pointercancel', this.onPointerCancel);
    canvas.removeEventListener('pointerleave', this.onPointerLeave);
    canvas.removeEventListener('lostpointercapture', this.onPointerCancel);
    canvas.removeEventListener('wheel', this.onWheel);
    canvas.removeEventListener('keydown', this.onKeyDown);
    canvas.removeEventListener('keyup', this.onKeyUp);
    canvas.removeEventListener('blur', this.onCanvasBlur);
    canvas.removeEventListener('contextmenu', this.onContextMenu);
    canvas.removeEventListener('dragstart', this.onDragStart);
    if (this.canvas === canvas) this.canvas = null;
  }

  private onContextMenu = (event: Event): void => {
    if (!this.ctrl.isOpen()) return;
    event.preventDefault();
    event.stopPropagation();
  };

  private onDragStart = (event: Event): void => { event.preventDefault(); };

  // ---------- queue / delivery ----------

  clearInputQueue(): void {
    this.pending = [];
    this.pendingMove = null;
    if (this.flushTimer) { window.clearTimeout(this.flushTimer); this.flushTimer = null; }
  }

  resetInputState(): void {
    this.clearInputQueue();
    this.dragging.clear();
    this.heldKeys.clear();
    this.screen.pointer.visible = false;
  }

  dropLocalInput(): void {
    this.resetInputState();
    if (this.canvas && document.activeElement === this.canvas) { try { this.canvas.blur(); } catch { /* ignore */ } }
    this.screen.pointer.visible = false;
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = window.setTimeout(() => { this.flushTimer = null; this.flushInput(); }, 33);
  }

  private enqueueInput(events: InputEvent[], immediate: boolean): void {
    if (!this.ctrl.isControl() || !this.ctrl.isOpen()) return;
    if (!events || !events.length) return;
    if (this.pendingMove) { this.pending.push(this.pendingMove); this.pendingMove = null; }
    for (const evt of events) this.pending.push(evt);
    if (immediate) this.flushInput();
    else this.scheduleFlush();
  }

  private queueMove(pt: { x: number; y: number }): void {
    if (!this.ctrl.isControl()) return;
    this.pendingMove = { t: 'm', x: round4(pt.x), y: round4(pt.y) };
    this.scheduleFlush();
  }

  private flushInput(): Promise<any> {
    if (this.flushTimer) { window.clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (!this.ctrl.isControl()) {
      this.pending = []; this.pendingMove = null;
      return this.inputChain;
    }
    const events = this.pending.splice(0);
    if (this.pendingMove) { events.push(this.pendingMove); this.pendingMove = null; }
    if (!events.length) return this.inputChain;
    if (events.length > 64) {
      this.pending = events.slice(64).concat(this.pending);
      events.length = 64;
      this.scheduleFlush();
    }
    const token = this.screen.token;
    const batch = events;
    this.inputChain = this.inputChain.then(async () => {
      if (token !== this.screen.token || this.ctrl.phase !== 'session' || !this.ctrl.isControl()) return;
      try {
        await apiPost('/input', { events: batch });
      } catch (error) {
        if (token !== this.screen.token || this.ctrl.phase !== 'session') return;
        this.handleInputError(error);
      }
    }).catch((error) => { console.warn('[lan-chat] 远程输入发送异常：', error); });
    return this.inputChain;
  }

  releaseAll(): Promise<any> {
    this.heldKeys.clear();
    this.dragging.clear();
    this.pending = [];
    this.pendingMove = null;
    if (this.flushTimer) { window.clearTimeout(this.flushTimer); this.flushTimer = null; }
    this.screen.pointer.visible = false;
    if (!this.ctrl.isControl()) return this.inputChain;
    this.pending.push({ t: 'r' });
    return this.flushInput();
  }

  async waitQuiet(maxMs = 400): Promise<void> {
    await Promise.race([this.inputChain.catch(() => undefined), sleep(maxMs)]);
  }

  private handleInputError(error: unknown): void {
    const code = error && typeof (error as { code?: string }).code === 'string' ? (error as { code?: string }).code as string : '';
    if (code === 'control-not-allowed') { this.ctrl.downgradeToWatch(); return; }
    if (TERMINAL_INPUT_ERRORS.has(code)) { this.ctrl.endSessionWithError(describeRemoteError(error)); return; }
    this.ctrl.setError(describeRemoteError(error));
  }

  // ---------- coordinates ----------

  private pointFromEvent(event: PointerEvent | WheelEvent): Pt | null {
    const canvas = this.canvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return null;
    const rectAspect = rect.width / rect.height;
    let frameAspect = rectAspect;
    if (this.screen.hasFrame && this.screen.frameAspect > 0) frameAspect = this.screen.frameAspect;
    let dispW = rect.width;
    let dispH = rect.height;
    if (rectAspect > frameAspect) dispW = rect.height * frameAspect;
    else dispH = rect.width / frameAspect;
    const left = rect.left + (rect.width - dispW) / 2;
    const top = rect.top + (rect.height - dispH) / 2;
    const rawX = (event.clientX - left) / dispW;
    const rawY = (event.clientY - top) / dispH;
    const inside = rawX >= 0 && rawX <= 1 && rawY >= 0 && rawY <= 1;
    return { x: clamp01(rawX), y: clamp01(rawY), inside };
  }

  // ---------- pointer handling ----------

  private onPointerDown = (event: PointerEvent): void => {
    if (!this.ctrl.isControl()) return;
    if (this.dragging.size > 0) return;
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 2) return;
    if (event.pointerType !== 'mouse' && !event.isPrimary) return;
    const pt = this.pointFromEvent(event);
    if (!pt || !pt.inside) return;
    event.preventDefault(); event.stopPropagation();
    try { this.canvas?.focus({ preventScroll: true }); } catch { /* ignore */ }
    try { this.canvas?.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    const button = event.pointerType === 'mouse' && event.button === 2 ? 'right' : 'left';
    const clicks = Number.isFinite(event.detail) && event.detail > 0 ? Math.min(3, event.detail) : 1;
    this.dragging.set(event.pointerId, button);
    this.screen.pointer = { x: pt.x, y: pt.y, visible: true };
    this.enqueueInput([{ t: 'd', b: button, x: round4(pt.x), y: round4(pt.y), n: clicks }], true);
    this.screen.schedulePointerRedraw();
  };

  private onPointerMove = (event: PointerEvent): void => {
    const pt = this.pointFromEvent(event);
    if (!pt) return;
    const active = this.dragging.has(event.pointerId);
    if (!this.ctrl.isControl()) {
      if (pt.inside) {
        if (event.pointerType === 'mouse') {
          this.screen.pointer = { x: pt.x, y: pt.y, visible: true };
          this.screen.schedulePointerRedraw();
        }
      } else if (event.pointerType === 'mouse' && this.screen.pointer.visible) {
        this.screen.pointer.visible = false; this.screen.schedulePointerRedraw();
      }
      return;
    }
    if (!active && event.pointerType !== 'mouse') return;
    if (!active && !pt.inside) {
      if (this.screen.pointer.visible) { this.screen.pointer.visible = false; this.screen.schedulePointerRedraw(); }
      return;
    }
    event.preventDefault(); event.stopPropagation();
    this.screen.pointer = { x: pt.x, y: pt.y, visible: true };
    this.queueMove(pt);
    this.screen.schedulePointerRedraw();
  };

  private endPointer(event: PointerEvent, cancelled: boolean): void {
    const button = this.dragging.get(event.pointerId);
    if (button == null) return;
    this.dragging.delete(event.pointerId);
    try {
      if (this.canvas && typeof this.canvas.hasPointerCapture === 'function' && this.canvas.hasPointerCapture(event.pointerId)) {
        this.canvas.releasePointerCapture(event.pointerId);
      }
    } catch { /* ignore */ }
    const pt = this.pointFromEvent(event);
    if (pt) this.screen.pointer = { x: pt.x, y: pt.y, visible: true };
    if (!this.ctrl.isControl()) { this.screen.pointer.visible = false; this.screen.schedulePointerRedraw(); return; }
    if (cancelled) { void this.releaseAll(); this.screen.schedulePointerRedraw(); return; }
    this.enqueueInput([{ t: 'u', b: button, x: round4(pt ? pt.x : this.screen.pointer.x), y: round4(pt ? pt.y : this.screen.pointer.y) }], true);
    if (event.pointerType !== 'mouse') { this.screen.pointer.visible = false; this.screen.schedulePointerRedraw(); }
  }

  private onPointerUp = (event: PointerEvent): void => {
    if (!this.dragging.has(event.pointerId)) return;
    if (this.ctrl.isControl()) { event.preventDefault(); event.stopPropagation(); }
    this.endPointer(event, false);
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (!this.dragging.has(event.pointerId)) return;
    if (this.ctrl.isControl()) { event.preventDefault(); event.stopPropagation(); }
    this.endPointer(event, true);
  };

  private onPointerLeave = (event: PointerEvent): void => {
    if (this.dragging.has(event.pointerId)) return;
    if (event.pointerType !== 'mouse') return;
    if (!this.screen.pointer.visible) return;
    this.screen.pointer.visible = false;
    this.screen.schedulePointerRedraw();
  };

  private onWheel = (event: WheelEvent): void => {
    if (!this.ctrl.isControl()) return;
    const pt = this.pointFromEvent(event);
    if (!pt || !pt.inside) return;
    event.preventDefault(); event.stopPropagation();
    this.screen.pointer = { x: pt.x, y: pt.y, visible: true };
    this.screen.schedulePointerRedraw();
    let dx = Number(event.deltaX) || 0;
    let dy = Number(event.deltaY) || 0;
    if (event.deltaMode === 1) { dx *= 16; dy *= 16; }
    else if (event.deltaMode === 2) { dx *= window.innerWidth || 800; dy *= window.innerHeight || 600; }
    dx = Math.max(-2000, Math.min(2000, dx));
    dy = Math.max(-2000, Math.min(2000, dy));
    this.enqueueInput([{ t: 'w', x: round4(pt.x), y: round4(pt.y), dx: Math.round(dx), dy: Math.round(dy) }], false);
  };

  private modifierFlags(event: KeyboardEvent): string[] {
    const flags: string[] = [];
    try {
      if (event.getModifierState('Shift')) flags.push('shift');
      if (event.getModifierState('Control')) flags.push('control');
      if (event.getModifierState('Alt')) flags.push('alt');
      if (event.getModifierState('Meta')) flags.push('meta');
    } catch { /* ignore */ }
    return flags;
  }

  private keyEvent(code: string, down: boolean, flags?: string[]): InputEvent {
    const evt: InputEvent = { t: 'k', code, down };
    if (flags && flags.length) evt.flags = flags;
    return evt;
  }

  private onKeyDown = (event: KeyboardEvent): void => {
    if (!this.ctrl.isControl()) return;
    if (event.key === 'Escape' || event.code === 'Escape') return;
    const code = event.code;
    if (!code) return;
    event.preventDefault(); event.stopPropagation();
    this.heldKeys.add(code);
    this.enqueueInput([this.keyEvent(code, true, this.modifierFlags(event))], true);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    if (!this.ctrl.isControl()) return;
    if (event.key === 'Escape' || event.code === 'Escape') return;
    const code = event.code;
    if (!code) return;
    event.preventDefault(); event.stopPropagation();
    if (!this.heldKeys.has(code)) return;
    this.heldKeys.delete(code);
    this.enqueueInput([this.keyEvent(code, false, this.modifierFlags(event))], true);
  };

  private onCanvasBlur = (): void => { void this.releaseAll(); this.screen.schedulePointerRedraw(); };

  // ---------- text / shortcut helpers (called by React controls) ----------

  sendText(value: string): void {
    if (!this.ctrl.isControl() || !value) return;
    this.enqueueInput([{ t: 'x', text: value }], true);
  }

  sendKey(code: string): void {
    if (!this.ctrl.isControl() || !code) return;
    this.enqueueInput([this.keyEvent(code, true, []), this.keyEvent(code, false, [])], true);
  }
}
