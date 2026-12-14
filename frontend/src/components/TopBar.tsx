// TopBar: room title, SSE connection pill and the main page actions.
import type { CSSProperties } from 'react';
import { MessageSquare, MonitorSmartphone, Trash2, Users } from 'lucide-react';
import { hueFromString, initialOf } from '../lib/util.js';
import { roomLabel } from '../lib/normalize';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';
import type { RemoteController } from '../lib/remote';
import { peopleWithSelf } from '../lib/people';

interface Props { store: ChatStore; controller: RemoteController; snap: ChatSnapshot }

export function TopBar({ store, controller, snap }: Props) {
  const self = snap.self;
  const count = peopleWithSelf(self, snap.clients).length;
  const selfAvatarStyle = { '--avatar-hue': String(hueFromString(self ? self.id : '')) } as CSSProperties;
  const openRemote = () => {
    if (!self) { store.notify('请先加入聊天室，再使用远程控制', 'error'); return; }
    void controller.openRemote();
  };

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true"><MessageSquare size={20} strokeWidth={1.8} /></span>
        <div className="brand-text">
          <h1 id="room-name">{roomLabel(snap.room)}</h1>
          <div id="conn-status" className="conn" data-state={snap.conn.state} role="status" aria-live="polite">
            <span className="conn-dot" aria-hidden="true" />
            <span id="conn-text">{snap.conn.text}</span>
          </div>
        </div>
      </div>
      <div className="top-actions">
        <button id="btn-people" type="button" className="ghost-btn mobile-only" aria-expanded={snap.peopleOpen}
          aria-controls="people" aria-label="在线成员" data-testid="btn-people"
          onClick={() => store.setPeopleOpen(true)}>
          <Users size={16} aria-hidden="true" /><span>在线</span>
          <span id="people-count-mobile" className="count-pill">{count}</span>
        </button>
        <button id="btn-remote" type="button" className="ghost-btn" title="远程控制" aria-label="远程控制"
          data-testid="btn-remote" onClick={openRemote}>
          <MonitorSmartphone size={16} aria-hidden="true" />
          <span className="btn-label remote-btn-label">远程控制</span>
        </button>
        <button id="btn-rename" type="button" className="self-chip" title="修改昵称" data-testid="btn-rename"
          disabled={!self} onClick={() => store.setRenameOpen(true)}>
          <span id="self-avatar" className="avatar avatar-sm" aria-hidden="true" style={selfAvatarStyle}>
            {initialOf(self && self.name ? self.name : '?')}
          </span>
          <span id="self-name">{self && self.name ? self.name : '未加入'}</span>
        </button>
        <button id="btn-clear" type="button" className="ghost-btn" title="清空本机聊天记录"
          aria-label="清空本机聊天记录" data-testid="btn-clear" onClick={() => void store.clearLocalHistory()}>
          <Trash2 size={15} aria-hidden="true" /><span className="btn-label">清空本地</span>
        </button>
      </div>
    </header>
  );
}
