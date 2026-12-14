// ChatPanel: message timeline plus the composer. The single composer box keeps attachments and recipients together.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Paperclip, ShieldCheck } from 'lucide-react';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';
import { MessageList } from './MessageList';

export function ChatPanel({ store, snap }: { store: ChatStore; snap: ChatSnapshot }) {
  const [length, setLength] = useState(0);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!snap.appVisible || focusedRef.current) return;
    focusedRef.current = true;
    // Phones should not pop the keyboard on their own when someone joins the room.
    let finePointer = false;
    try { finePointer = window.matchMedia('(pointer: fine)').matches; } catch { /* ignore */ }
    if (!finePointer || window.innerWidth <= 860) return;
    const frame = window.requestAnimationFrame(() => {
      try { textRef.current?.focus({ preventScroll: true }); } catch { /* ignore */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [snap.appVisible]);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(180, Math.max(46, el.scrollHeight)) + 'px';
  }, [length]);

  const maxChars = snap.limits.maxMessageChars || 4000;
  const others = snap.clients.filter((client) => client.id !== (snap.self ? snap.self.id : ''));
  const submit = async () => {
    if (snap.sending) return;
    const value = textRef.current ? textRef.current.value : '';
    const result = await store.sendMessage(value);
    if (result.ok) { if (textRef.current) textRef.current.value = ''; setLength(0); }
    try { textRef.current?.focus(); } catch { /* ignore */ }
  };

  return (
    <main className="chat">
      <MessageList store={store} snap={snap} />
      <form id="composer" className="composer" autoComplete="off" ref={formRef}
        onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <div className="composer-box">
          <textarea id="text-input" className="text-input" rows={1} maxLength={maxChars}
            name="message" placeholder="说点什么…" aria-label="消息内容" title="Enter 发送，Shift+Enter 换行" data-testid="text-input"
            ref={textRef} onChange={(event) => setLength(event.target.value.length)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                formRef.current?.requestSubmit();
              }
            }} />
          <div className="composer-row">
            <div className="composer-file">
              <button id="btn-attach" type="button" className="attach-btn" title="发送文件" aria-label="发送文件"
                data-testid="btn-attach" onClick={() => fileRef.current?.click()}>
                <Paperclip size={17} strokeWidth={1.9} aria-hidden="true" />
                <span className="attach-label">文件</span>
              </button>
              <select id="target-select" className="target-select" name="file-target" aria-label="文件发给谁" title="文件发给谁"
                value={snap.fileTarget || 'all'} disabled={others.length === 0}
                onChange={(event) => store.setFileTarget(event.target.value)}>
                <option value="all">
                  {others.length ? '所有在线（' + others.length + '）' : '暂无其他在线'}
                </option>
                {others.map((client) => <option key={client.id} value={client.id}>{'发给 ' + client.name}</option>)}
              </select>
            </div>
            <button id="btn-send" type="submit" className="send-btn" data-testid="btn-send" disabled={snap.sending}>
              <span>{snap.sending ? '发送中…' : '发送'}</span>
              <ArrowUp size={16} strokeWidth={2.1} aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="composer-meta">
          <span className="privacy-note">
            <ShieldCheck size={13} aria-hidden="true" />
            <span>消息只在浏览器之间流转，不写入服务器磁盘；文件通过点对点直传。</span>
          </span>
          <span className="composer-hint">Enter 发送，Shift+Enter 换行</span>
          <span id="char-count" className={'char-count' + (length > maxChars ? ' over' : '')}>
            {length ? length + ' / ' + maxChars : ''}
          </span>
        </div>
        <input id="file-input" ref={fileRef} type="file" multiple hidden
          onChange={(event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = '';
            store.handleSelectedFiles(files);
          }} />
      </form>
    </main>
  );
}
