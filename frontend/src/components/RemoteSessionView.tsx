// RemoteSessionView: session-phase UI with compact immersive toolbar, display picker, canvas and tool sheet.
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Hand, Keyboard, Maximize2, Minimize2, Monitor, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import type { RemoteController, RemoteSnapshot } from '../lib/remote';
import { displayOptionText } from '../lib/remote';
import type { RemoteViewport } from '../hooks/useRemoteViewport';

interface Props {
  controller: RemoteController;
  snap: RemoteSnapshot;
  viewport: RemoteViewport;
  setCanvasNode: (node: HTMLCanvasElement | null) => void;
}

const KEYS: Array<[string, string]> = [['Enter', '回车'], ['Backspace', '退格'], ['Escape', 'Esc']];

export function RemoteSessionView({ controller, snap, viewport, setCanvasNode }: Props) {
  const { immersive, nativeActive, portrait, toolsOpen, zoom } = viewport;
  const remoteTextRef = useRef<HTMLInputElement>(null);
  const [zoomSize, setZoomSize] = useState<{ w: number; h: number } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const control = !!(snap.session && snap.session.control);
  const panActive = zoom > 1 && (!control || viewport.panMode);

  // 1x/2x zoom: compute the contained image size, then scale that box around the viewport centre.
  useEffect(() => {
    if (zoom <= 1) { setZoomSize(null); return; }
    const box = scrollRef.current;
    if (!box) return;
    const measure = () => {
      const cw = box.clientWidth; const ch = box.clientHeight;
      if (cw <= 0 || ch <= 0) return;
      const aspect = controller.screen.frameAspect > 0 ? controller.screen.frameAspect : 16 / 9;
      let bw = cw; let bh = cw / aspect;
      if (bh > ch) { bh = ch; bw = ch * aspect; }
      setZoomSize({ w: Math.round(bw * zoom), h: Math.round(bh * zoom) });
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') { observer = new ResizeObserver(measure); observer.observe(box); }
    return () => { observer?.disconnect(); };
  }, [zoom, snap.session?.displayId, snap.hasFrame, controller]);

  useEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    if (!zoomSize) { box.scrollLeft = 0; box.scrollTop = 0; return; }
    box.scrollLeft = Math.max(0, (box.scrollWidth - box.clientWidth) / 2);
    box.scrollTop = Math.max(0, (box.scrollHeight - box.clientHeight) / 2);
  }, [zoomSize]);

  const onPanDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = scrollRef.current;
    if (!box) return;
    event.preventDefault();
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore */ }
    panRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop };
  };
  const onPanMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    const box = scrollRef.current;
    if (!pan || !box || pan.id !== event.pointerId) return;
    box.scrollLeft = pan.left - (event.clientX - pan.x);
    box.scrollTop = pan.top - (event.clientY - pan.y);
  };
  const onPanEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panRef.current && panRef.current.id === event.pointerId) panRef.current = null;
  };

  const currentDisplay = snap.displayBusy && snap.pendingDisplayId
    ? snap.pendingDisplayId
    : (snap.session && snap.session.displayId) || '';
  const displayValue = snap.displays.some((display) => display.id === currentDisplay)
    ? currentDisplay
    : (snap.displays[0] ? snap.displays[0].id : '');
  const controlsVisible = control && (!immersive || toolsOpen);
  const fullscreenLabel = immersive || nativeActive ? '退出全屏' : '全屏';

  return (
    <section id="remote-session" className="remote-session" hidden={snap.phase !== 'session'} data-control={control ? 'true' : 'false'}>
      <div className="remote-top">
        <div className="remote-toolbar">
          <div className="remote-toolbar-main">
            <span id="remote-mode" className="remote-mode" data-mode={control ? 'control' : 'watch'}>{control ? '正在控制' : '仅观看'}</span>
            <span id="remote-connection" className="remote-connection" data-state={snap.connection.kind} role="status" aria-live="polite">
              <span className="remote-connection-dot" aria-hidden="true" />
              <span id="remote-connection-text">{snap.connection.text}</span>
            </span>
          </div>
          <div className="remote-toolbar-actions">
            {control && (
              <button id="btn-remote-tools" type="button" className="ghost-btn" data-testid="btn-remote-tools"
                aria-expanded={toolsOpen} aria-label="文字与快捷按键" title="文字与快捷按键"
                onClick={() => viewport.setToolsOpen((open) => !open)}>
                <Keyboard size={16} aria-hidden="true" /><span>工具</span>
              </button>
            )}
            <button id="btn-remote-zoom" type="button" className="ghost-btn" data-testid="btn-remote-zoom"
              aria-label={zoom > 1 ? '还原画面' : '放大画面 2 倍'} title={zoom > 1 ? '还原画面' : '放大画面 2 倍'}
              onClick={viewport.toggleZoom}>
              {zoom > 1 ? <ZoomOut size={16} aria-hidden="true" /> : <ZoomIn size={16} aria-hidden="true" />}
              <span>{zoom === 1 ? '1×' : '2×'}</span>
            </button>
            <button id="btn-remote-fullscreen" type="button" className="ghost-btn" data-testid="btn-remote-fullscreen"
              aria-label={fullscreenLabel} title={fullscreenLabel} onClick={() => void viewport.handleFullscreenToggle()}>
              {immersive || nativeActive ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              <span>{fullscreenLabel}</span>
            </button>
            <button id="remote-disconnect" type="button" className="ghost-btn remote-disconnect" data-testid="remote-disconnect"
              disabled={snap.leaving} onClick={() => void controller.disconnectCurrent()}>
              {snap.leaving ? '正在断开…' : '断开控制'}
            </button>
          </div>
        </div>

        <div id="remote-display-row" className="remote-display-row" hidden={!(snap.phase === 'session' && snap.displays.length > 1)}
          data-busy={snap.displayBusy ? 'true' : 'false'}>
          <label className="remote-display-label" htmlFor="remote-display-select">
            <Monitor size={15} aria-hidden="true" /><span>屏幕</span>
          </label>
          <select id="remote-display-select" className="remote-display-select" aria-label="切换要查看和控制的屏幕"
            value={displayValue} disabled={snap.displayBusy}
            onChange={(event) => { void controller.switchDisplay(event.target.value); }}>
            {snap.displays.map((display, index) => (
              <option key={display.id} value={display.id}>{displayOptionText(display, index)}</option>
            ))}
          </select>
          <span id="remote-display-count" className="remote-display-count">
            {snap.displayBusy ? '正在切换…' : snap.displays.length + ' 块屏幕'}
          </span>
        </div>

        <p id="remote-watch-note" className="remote-watch-note" hidden={control}>
          <strong>仅观看</strong>
          <span>电脑端尚未授予键鼠输入权限，你可以看画面，但暂时不能操作。</span>
        </p>

        {immersive && portrait && (
          <p id="remote-orient-hint" className="remote-orient-hint" role="status">
            <RotateCw size={13} aria-hidden="true" /><span>横屏观看更清楚</span>
          </p>
        )}
      </div>

      <div id="remote-stage" className={'remote-stage' + (zoom > 1 ? ' zoomed' : '')} data-zoom={zoom}>
        <div className="remote-zoom-scroll" ref={scrollRef}>
          <div className="remote-zoom-inner" style={zoomSize ? { width: zoomSize.w + 'px', height: zoomSize.h + 'px' } : undefined}>
            <canvas
              id="remote-canvas"
              ref={setCanvasNode}
              className="remote-canvas"
              width={1} height={1}
              tabIndex={control ? 0 : -1}
              aria-label={control ? '电脑画面。点击画面后可用键盘和鼠标操作；按 Escape 退出远程控制。' : '电脑画面（仅观看）'}
              style={zoomSize ? { width: '100%', height: '100%', objectFit: 'fill' } : undefined}
            />
          </div>
        </div>
        {panActive && (
          <div
            className="remote-pan-layer"
            data-testid="remote-pan-layer"
            onPointerDown={onPanDown}
            onPointerMove={onPanMove}
            onPointerUp={onPanEnd}
            onPointerCancel={onPanEnd}
          />
        )}
        <div id="remote-veil" className="remote-veil" hidden={snap.hasFrame}>
          <span className="remote-spinner" aria-hidden="true" />
          <span id="remote-veil-text">正在获取画面…</span>
        </div>
      </div>

      <div id="remote-controls" className="remote-controls" hidden={!controlsVisible}>
        {immersive && (
          <div className="remote-immersive-actions">
            {!nativeActive && (
              <button id="btn-remote-native-fullscreen" type="button" className="ghost-btn"
                onClick={() => { void viewport.requestNativeFullscreen(); }}>
                <Maximize2 size={15} aria-hidden="true" /><span>系统全屏</span>
              </button>
            )}
            {zoom > 1 && (
              <button id="btn-remote-pan" type="button" className="ghost-btn" aria-pressed={viewport.panMode}
                onClick={() => {
                  const next = !viewport.panMode;
                  if (next) {
                    // 先收起工具面板，等它离开命中区域后再铺满整块的拖动层，避免首帧被挡住。
                    viewport.setToolsOpen(false);
                    window.requestAnimationFrame(() => viewport.setPanMode(true));
                  } else {
                    viewport.setPanMode(false);
                  }
                }}>
                <Hand size={15} aria-hidden="true" /><span>{viewport.panMode ? '结束拖动' : '拖动画面'}</span>
              </button>
            )}
          </div>
        )}
        <form id="remote-text-form" className="remote-text-form" autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            const value = remoteTextRef.current ? remoteTextRef.current.value : '';
            if (!value) return;
            controller.input.sendText(value);
            remoteTextRef.current!.value = '';
          }}>
          <label className="remote-sr" htmlFor="remote-text">向电脑输入文字</label>
          <input id="remote-text" className="remote-text" name="remote-text" type="text" maxLength={1024} placeholder="向电脑输入文字…"
            enterKeyHint="send" autoComplete="off" autoCapitalize="off" spellCheck={false}
            ref={remoteTextRef} />
          <button id="remote-text-send" type="submit" className="primary-btn remote-send">发送</button>
        </form>
        <div className="remote-keyrow" role="group" aria-label="手机快捷按键">
          {KEYS.map(([code, label]) => (
            <button key={code} type="button" className="remote-key" data-remote-key={code}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                controller.input.sendKey(code);
              }}>
              {label}
            </button>
          ))}
        </div>
        <p className="remote-hint">点击画面后可直接用键盘操作。按 Esc 退出远程控制；需要向电脑发送 Esc 键时点上面的按钮。</p>
      </div>
    </section>
  );
}