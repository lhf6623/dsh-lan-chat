// Gate: nickname entry. Desktop gets a room poster; mobile keeps the same voice with a compact header.
import { useEffect, useRef } from 'react';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';
import { BrandMark } from './BrandMark';
import { ThemePicker } from './ThemePicker';
import type { ThemePreference } from '../lib/theme';

interface Props {
  store: ChatStore;
  snap: ChatSnapshot;
  theme: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
}

export function Gate({ store, snap, theme, onThemeChange }: Props) {
  const nameRef = useRef<HTMLInputElement>(null);
  const busy = snap.gateBusy;

  useEffect(() => {
    if (snap.gateError) nameRef.current?.focus();
  }, [snap.gateError]);
  return (
    <section id="gate" className="gate" aria-labelledby="gate-title" hidden={snap.appVisible}>
      <div className="gate-poster" aria-hidden="true">
        <div className="gate-brand">
          <span className="gate-brand-mark"><BrandMark size={26} /></span>
          <span>局域网聊天</span>
        </div>
        <div className="gate-poster-copy">
          <p className="gate-kicker">同一个网段</p>
          <p className="gate-display">就在<br />身边。</p>
          <p className="gate-blurb">不经过外网，不需要账号。<br />和身边的同事直接说话、传文件。</p>
        </div>
        <svg className="gate-graph" viewBox="0 0 420 250" fill="none">
          <path d="M6 216 102 158 193 199 284 94 414 137" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 9" strokeLinecap="round" />
          <path d="M102 158 130 53M193 199 245 244M284 94 339 48" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2 9" strokeLinecap="round" />
          <circle cx="6" cy="216" r="5" fill="currentColor" />
          <circle cx="102" cy="158" r="7" fill="currentColor" />
          <circle cx="193" cy="199" r="5" fill="currentColor" />
          <circle cx="130" cy="53" r="4" fill="currentColor" />
          <circle cx="245" cy="244" r="4" fill="currentColor" />
          <circle cx="414" cy="137" r="5" fill="currentColor" />
          <circle cx="339" cy="48" r="4" fill="currentColor" />
          <circle className="gate-graph-hot" cx="284" cy="94" r="13" />
          <circle cx="284" cy="94" r="5" fill="currentColor" />
        </svg>
      </div>
      <form id="gate-form" className="gate-card" noValidate
        onSubmit={(event) => { event.preventDefault(); void store.submitGate(nameRef.current ? nameRef.current.value : ''); }}>
        <div className="gate-form-head">
          <p className="gate-room"><span className="gate-room-dot" aria-hidden="true" />先留个称呼</p>
          <h1 id="gate-title">加入局域网聊天</h1>
          <p className="gate-sub">输入一个同事认得出的昵称。聊天记录只保存在这个浏览器里，不会上传。</p>
        </div>
        <label className="field" htmlFor="gate-name">
          <span>昵称</span>
          <input id="gate-name" name="name" type="text" maxLength={24} autoComplete="nickname" autoCapitalize="off"
            spellCheck={false} placeholder="例如：小王" required disabled={busy} defaultValue={snap.name || ''} ref={nameRef}
            aria-describedby="gate-error" aria-invalid={snap.gateError ? true : undefined} />
        </label>
        <p id="gate-error" className="form-error" role="alert">{snap.gateError}</p>
        <button id="gate-submit" className="primary-btn" type="submit" disabled={busy}>
          {busy ? (snap.gateLabel || '请稍候…') : '进入聊天'}
        </button>
        <p className="gate-note">同网段直连，不经过外网，也不需要账号。</p>
        <div className="gate-theme">
          <ThemePicker value={theme} onChange={onThemeChange} />
        </div>
      </form>
    </section>
  );
}
