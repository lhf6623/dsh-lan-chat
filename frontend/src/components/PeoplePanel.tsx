// PeoplePanel: online member list, mobile drawer styling comes from the legacy CSS.
import type { CSSProperties } from 'react';
import { X } from 'lucide-react';
import { hueFromString, initialOf } from '../lib/util.js';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot } from '../lib/chat-types';
import { peopleWithSelf } from '../lib/people';
import type { ThemePreference } from '../lib/theme';
import { ThemePicker } from './ThemePicker';

interface Props {
  store: ChatStore;
  snap: ChatSnapshot;
  theme: ThemePreference;
  onThemeChange: (next: ThemePreference) => void;
}

export function PeoplePanel({ store, snap, theme, onThemeChange }: Props) {
  const self = snap.self;
  const people = peopleWithSelf(self, snap.clients);
  const count = people.length;
  return (
    <aside id="people" className={'people' + (snap.peopleOpen ? ' open' : '')} aria-label="在线成员">
      <div className="people-head">
        <h2>在线成员 <span id="people-count" className="count-badge">{count}</span></h2>
        <button id="btn-people-close" type="button" className="icon-btn mobile-only"
          aria-label="关闭在线成员列表" onClick={() => store.setPeopleOpen(false)}>
          <X size={18} aria-hidden="true" />
        </button>
      </div>
      <ul id="people-list" className="people-list">
        {people.map((client) => {
          const isSelf = !!self && client.id === self.id;
          const style = { '--avatar-hue': String(hueFromString(client.id)) } as CSSProperties;
          return (
            <li key={client.id} className={isSelf ? 'person self' : 'person'}>
              <span className="avatar" aria-hidden="true" style={style}>{initialOf(client.name)}</span>
              <div className="person-meta">
                <span className="person-name">{client.name}</span>
                {isSelf ? <span className="badge">我</span> : client.ip ? <span className="person-ip">{client.ip}</span> : null}
              </div>
            </li>
          );
        })}
      </ul>
      <p id="people-empty" className="people-empty" hidden={count > 1}>
        {self ? '还没有其他人在线。把页面地址发给同网段的同事，对方打开即可加入。' : '正在等待连接…'}
      </p>
      <div className="people-foot">
        <p>同网段的同事打开这个页面地址即可加入，不需要安装任何东西。</p>
        <ThemePicker value={theme} onChange={onThemeChange} tone="rail" />
      </div>
    </aside>
  );
}
