// RenameDialog: Radix Dialog form for changing the nickname.
import { useEffect, useRef } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';

export function RenameDialog({ store, snap }: { store: ChatStore; snap: ChatSnapshot }) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!snap.renameOpen) return;
    if (inputRef.current) inputRef.current.value = snap.name || (snap.self && snap.self.name) || '';
    const frame = window.requestAnimationFrame(() => {
      try { inputRef.current?.focus(); inputRef.current?.select(); } catch { /* ignore */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [snap.renameOpen]);

  return (
    <Dialog.Root open={snap.renameOpen} onOpenChange={(open) => store.setRenameOpen(open)}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content id="rename-dialog" className="dialog dialog-card" aria-labelledby="rename-title" data-testid="rename-dialog">
          <form id="rename-form" className="dialog-form" noValidate
            onSubmit={(event) => { event.preventDefault(); void store.rename(inputRef.current ? inputRef.current.value : ''); }}>
            <Dialog.Title asChild id="rename-title"><h2>修改昵称</h2></Dialog.Title>
            <Dialog.Description className="dialog-sub">新昵称会立即显示给所有在线同事。</Dialog.Description>
            <label className="field" htmlFor="rename-input">
              <span>昵称</span>
              <input id="rename-input" ref={inputRef} name="name" type="text" maxLength={24} autoComplete="nickname"
                autoCapitalize="off" spellCheck={false} required aria-describedby="rename-error"
                aria-invalid={snap.renameError ? true : undefined} />
            </label>
            <p id="rename-error" className="form-error" role="alert">{snap.renameError}</p>
            <div className="dialog-actions">
              <button id="rename-cancel" className="ghost-btn" type="button" onClick={() => store.setRenameOpen(false)}>取消</button>
              <button id="rename-submit" className="primary-btn" type="submit" disabled={snap.renameBusy}>
                {snap.renameBusy ? '保存中…' : '保存'}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}