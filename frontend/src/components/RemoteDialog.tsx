// RemoteDialog: Radix Dialog shell (native <dialog open> content for legacy id/open compatibility).
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { MonitorSmartphone, X } from 'lucide-react';
import type { RemoteController } from '../lib/remote';
import { useRemoteViewport } from '../hooks/useRemoteViewport';
import { RemoteSessionView } from './RemoteSessionView';

export function RemoteDialog({ controller }: { controller: RemoteController }) {
  const snap = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const open = snap.phase !== 'closed';
  const viewport = useRemoteViewport(controller, snap);
  const { immersive, nativeActive } = viewport;
  const setCanvasNode = useCallback((node: HTMLCanvasElement | null) => { controller.attachCanvas(node); }, [controller]);
  const [password, setPassword] = useState('');

  useEffect(() => { if (!open) setPassword(''); }, [open]);

  // Escape always exits remote control on desktop; canvas-focused Esc is left for this handler.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.code !== 'Escape') return;
      if (event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      void controller.requestClose();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.code !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [open, controller]);

  useEffect(() => {
    const onBlur = () => { if (controller.phase === 'session') void controller.input.releaseAll(); };
    const onVisibility = () => { if (document.hidden && controller.phase === 'session') void controller.input.releaseAll(); };
    const onPageHide = () => controller.releaseOnPageHide();
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [controller]);

  const phase = snap.phase;
  const inIntro = phase === 'intro' || phase === 'loading' || phase === 'requesting';
  const atHost = snap.introKind === 'host';
  const verifying = phase === 'requesting';
  let introTitle = '';
  let introText = '';
  let showPassword = false;
  let showRecheck = false;
  if (phase === 'loading') {
    introTitle = '正在检查远程控制状态…';
    introText = '稍等片刻，正在确认这台电脑是否开启了远程控制。';
  } else if (atHost) {
    introTitle = '当前浏览器就在主机上';
    introText = '不能从运行 Hub 的这台电脑控制它自己：远程画面会拍到正在显示该画面的屏幕，形成镜像循环。请换用手机、平板或另一台电脑打开这个页面后再输入控制密码。';
    showRecheck = true;
  } else if (snap.introKind === 'disabled') {
    introTitle = '电脑未开启远程控制';
    introText = '请让电脑前的主机在 DeepSeek Harness 的「局域网聊天服务 → 服务」里开启「允许远程控制」并设置控制密码，然后再检查一次。';
    showRecheck = true;
  } else if (snap.introKind === 'unsupported') {
    introTitle = '当前系统不支持远程控制';
    introText = '这台电脑暂时不能提供屏幕查看和键鼠控制，仍可正常聊天和传文件。';
  } else if (snap.introKind === 'no-password') {
    introTitle = '主机还没有设置控制密码';
    introText = '请让电脑前的主机在 DeepSeek Harness 的「局域网聊天服务 → 服务」里设置控制密码，然后再检查一次。';
    showRecheck = true;
  } else if (snap.introKind === 'busy') {
    introTitle = '已经有其他人在控制这台电脑';
    introText = '同一时间只允许一个人控制。等对方断开后，再重新检查状态。';
    showRecheck = true;
  } else if (snap.introKind === 'error') {
    introTitle = '无法读取远程控制状态';
    introText = '请确认电脑端的局域网聊天服务正在运行，然后重新检查。';
    showRecheck = true;
  } else {
    introTitle = '输入控制密码';
    introText = '密码正确即可直接控制这台电脑，不需要电脑前的人再确认。请向电脑主人询问密码；同一时间只允许一个人控制。';
    showPassword = true;
  }

  return (
    <Dialog.Root open={open} onOpenChange={(nextOpen) => { if (!nextOpen) void controller.requestClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="remote-overlay" data-testid="remote-overlay" />
        <Dialog.Content
          asChild
          aria-labelledby="remote-title"
          aria-describedby="remote-description"
          onEscapeKeyDown={(event) => { event.preventDefault(); void controller.requestClose(); }}
          onPointerDownOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <dialog
            id="remote-dialog"
            ref={viewport.contentRef}
            open
            className={'remote-dialog' + (immersive ? ' immersive' : '')}
            data-phase={phase}
            data-immersive={immersive ? 'true' : 'false'}
            data-native-fullscreen={nativeActive ? 'true' : 'false'}
          >
            <div className="remote-shell">
              <header className="remote-head">
                <div className="remote-head-copy">
                  <Dialog.Title asChild id="remote-title"><h2>远程控制</h2></Dialog.Title>
                  <Dialog.Description asChild>
                    <p id="remote-description" className="remote-lede">{atHost ? '当前浏览器就在主机上，不能从这里控制它自己。' : '查看这台电脑的屏幕，并在此设备上用鼠标、键盘或文字直接操作。'}</p>
                  </Dialog.Description>
                </div>
                <button id="remote-close" type="button" className="icon-btn remote-close"
                  aria-label="关闭并断开远程控制" title="关闭并断开" data-testid="remote-close"
                  onClick={() => void controller.requestClose()}>
                  <X size={18} aria-hidden="true" />
                </button>
              </header>

              <div className="remote-body">
                <section id="remote-intro" className="remote-panel remote-intro" aria-live="polite" hidden={!inIntro}>
                  <div className="remote-orbit" aria-hidden="true"><MonitorSmartphone size={48} strokeWidth={1.6} /></div>
                  <h3 id="remote-intro-title">{introTitle}</h3>
                  <p id="remote-intro-text" className="remote-intro-text">{introText}</p>
                  {showPassword ? (
                    <form className="remote-password-form" id="remote-password-form"
                      onSubmit={(event) => { event.preventDefault(); if (!verifying) void controller.requestControl(password); }}>
                      <label className="remote-password-label" htmlFor="remote-password-input">控制密码</label>
                      <div className="remote-password-row">
                        <input id="remote-password-input" name="remote-password" type="password"
                          className="remote-password-input" autoComplete="current-password" autoCapitalize="off"
                          spellCheck={false} maxLength={128} placeholder="输入主机设置的控制密码"
                          value={password} disabled={verifying}
                          onChange={(event) => setPassword(event.target.value)} aria-describedby="remote-password-hint" />
                        <button id="remote-request" type="submit" className="primary-btn remote-request"
                          data-testid="remote-request" disabled={verifying || password.length === 0}>
                          {verifying ? '正在验证…' : '开始控制'}
                        </button>
                      </div>
                      <p id="remote-password-hint" className="remote-password-hint">密码正确后直接进入控制，不用等电脑前的人确认。</p>
                    </form>
                  ) : null}
                  {showRecheck ? (
                    <div className="remote-intro-actions">
                      <button id="remote-recheck" type="button" className="ghost-btn" data-testid="remote-recheck"
                        disabled={phase === 'loading' || phase === 'requesting'}
                        onClick={() => void controller.recheck()}>重新检查状态</button>
                    </div>
                  ) : null}
                </section>

                <RemoteSessionView controller={controller} snap={snap} viewport={viewport} setCanvasNode={setCanvasNode} />
              </div>

              <p id="remote-error" className="remote-error" role="alert" hidden={!snap.error}>{snap.error}</p>
            </div>
          </dialog>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}