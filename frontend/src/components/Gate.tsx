// Gate: nickname entry screen (kept mounted with hidden like the legacy page).
// The input is deliberately uncontrolled so legacy scripts can assign .value and requestSubmit().
import { useRef } from 'react';
import { MessageSquare } from 'lucide-react';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';

export function Gate({ store, snap }: { store: ChatStore; snap: ChatSnapshot }) {
  const nameRef = useRef<HTMLInputElement>(null);
  const busy = snap.gateBusy;
  return (
    <section id="gate" className="gate" aria-labelledby="gate-title" hidden={snap.appVisible}>
      <form id="gate-form" className="gate-card" noValidate
        onSubmit={(event) => { event.preventDefault(); void store.submitGate(nameRef.current ? nameRef.current.value : ''); }}>
        <div className="gate-mark" aria-hidden="true"><MessageSquare size={28} strokeWidth={1.8} /></div>
        <h1 id="gate-title">加入局域网聊天</h1>
        <p className="gate-sub">输入一个同事认得出的昵称。聊天记录只保存在这个浏览器里，不会上传。</p>
        <label className="field" htmlFor="gate-name">
          <span>昵称</span>
          <input id="gate-name" name="name" type="text" maxLength={24} autoComplete="nickname" autoCapitalize="off"
            spellCheck={false} placeholder="例如：小王" required disabled={busy} defaultValue={snap.name || ''} ref={nameRef} />
        </label>
        <p id="gate-error" className="form-error" role="alert">{snap.gateError}</p>
        <button id="gate-submit" className="primary-btn" type="submit" disabled={busy}>
          {busy ? (snap.gateLabel || '请稍候…') : '进入聊天'}
        </button>
        <p className="gate-note">局域网直连 · 不经过外网 · 不需要账号</p>
      </form>
    </section>
  );
}
