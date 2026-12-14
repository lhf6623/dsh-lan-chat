// App: composes the chat store, remote controller and React views; wires page-level listeners.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChatStore } from './lib/chat-store';
import { RemoteController } from './lib/remote';
import { Gate } from './components/Gate';
import { TopBar } from './components/TopBar';
import { ChatPanel } from './components/ChatPanel';
import { PeoplePanel } from './components/PeoplePanel';
import { RenameDialog } from './components/RenameDialog';
import { RemoteDialog } from './components/RemoteDialog';
import { Toasts } from './components/Toasts';
import { useThemePreference } from './hooks/useThemePreference';

function hasFileDrag(event: DragEvent): boolean {
  const data = event.dataTransfer;
  if (!data) return false;
  try { return Array.from(data.types || []).includes('Files'); } catch { return false; }
}

export function App() {
  const [store] = useState(() => new ChatStore());
  const [controller] = useState(() => new RemoteController({ notify: (message, kind) => store.notify(message, kind) }));
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const [theme, changeTheme] = useThemePreference();
  const appRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    store.onEnterChat = () => { void controller.resumeIfActive(); };
    void store.boot();
  }, [store, controller]);

  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      if (!hasFileDrag(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      const app = appRef.current;
      const target = event.target as Node | null;
      if (app && !app.hidden && target && app.contains(target)) store.setDropActive(true);
    };
    const onDragLeave = (event: DragEvent) => { if (!event.relatedTarget) store.setDropActive(false); };
    const onDrop = (event: DragEvent) => {
      if (!hasFileDrag(event)) return;
      event.preventDefault();
      store.setDropActive(false);
      const app = appRef.current;
      if (!store.getSnapshot().appVisible || !app) return;
      const target = event.target as Node | null;
      if (!target || !app.contains(target)) return;
      const files = event.dataTransfer ? event.dataTransfer.files : null;
      if (files && files.length) store.handleSelectedFiles(files);
    };
    const onOnline = () => store.setOnlineNotice();
    const onOffline = () => store.setOfflineNotice();
    const onVisibility = () => { if (!document.hidden) store.reconnectIfNeeded(); };
    const onPageHide = () => store.cancelAllTransfers();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && store.getSnapshot().peopleOpen) store.setPeopleOpen(false);
    };
    let query: MediaQueryList | null = null;
    let onQueryChange: (() => void) | null = null;
    try {
      query = window.matchMedia('(max-width: 800px)');
      onQueryChange = () => { if (query && !query.matches) store.setPeopleOpen(false); };
      if (typeof query.addEventListener === 'function') query.addEventListener('change', onQueryChange);
    } catch { /* matchMedia unavailable */ }

    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('keydown', onKeyDown);
      if (query && onQueryChange && typeof query.removeEventListener === 'function') query.removeEventListener('change', onQueryChange);
    };
  }, [store]);

  return (
    <>
      <Gate store={store} snap={snap} theme={theme} onThemeChange={changeTheme} />
      <div id="app" className="app" hidden={!snap.appVisible} ref={appRef}>
        <a className="skip-link" href="#text-input">跳到消息输入框</a>
        <div className="room-rail">
          <TopBar store={store} controller={controller} snap={snap} />
          <PeoplePanel store={store} snap={snap} theme={theme} onThemeChange={changeTheme} />
        </div>
        <ChatPanel store={store} snap={snap} />
        <div id="people-backdrop" className="people-backdrop" hidden={!snap.peopleOpen}
          onClick={() => store.setPeopleOpen(false)} />
      </div>
      <RenameDialog store={store} snap={snap} />
      <RemoteDialog controller={controller} />
      <Toasts toasts={snap.toasts} />
    </>
  );
}
