// MessageList: timeline rendering with date separators, sender continuation and jump-to-latest.
import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { BrandMark } from './BrandMark';
import { dayKey, formatClock, formatDay, hueFromString, initialOf } from '../lib/util.js';
import type { ChatStore } from '../lib/chat-store';
import type { ChatSnapshot, ChatItem, TextItem } from '../lib/chat-types';
import { FileCard } from './FileCard';
import { ImageMessage } from './ImageMessage';
import { parseImageDataUrl } from '../lib/attachments.js';

function MessageRow({ item, selfId, continuation }: { item: TextItem; selfId: string; continuation: boolean }) {
  const isSelf = item.fromId === selfId;
  const time = new Date(item.at);
  const style = { '--avatar-hue': String(hueFromString(item.fromId)) } as CSSProperties;
  return (
    <div className={'msg' + (isSelf ? ' self' : '') + (continuation ? ' continuation' : '')}>
      <div className="avatar" aria-hidden="true" style={style}>{initialOf(item.fromName)}</div>
      <div className="msg-body">
        <div className="msg-head">
          <span className="msg-name">{isSelf ? '我' : item.fromName}</span>
          <time className="msg-time" dateTime={Number.isNaN(time.getTime()) ? undefined : time.toISOString()}>{formatClock(item.at)}</time>
        </div>
        <div className="bubble">{item.text}</div>
      </div>
    </div>
  );
}

export function MessageList({ store, snap }: { store: ChatStore; snap: ChatSnapshot }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const prevCountRef = useRef(0);
  const lastSignalRef = useRef(0);
  const [pendingNew, setPendingNew] = useState(0);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const prevCount = prevCountRef.current;
    prevCountRef.current = snap.timeline.length;
    if (!snap.appVisible) return;
    if (lastSignalRef.current !== snap.scrollSignal) {
      lastSignalRef.current = snap.scrollSignal;
      box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      setPendingNew(0);
      return;
    }
    const added = snap.timeline.length - prevCount;
    if (added <= 0) return;
    if (nearBottomRef.current) {
      box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
      setPendingNew(0);
    } else {
      setPendingNew((value) => value + added);
    }
  }, [snap.timeline, snap.scrollSignal, snap.appVisible]);

  const onScroll = () => {
    const box = boxRef.current;
    if (!box) return;
    const near = box.scrollHeight - box.scrollTop - box.clientHeight < 150;
    nearBottomRef.current = near;
    if (near) setPendingNew(0);
  };

  const jumpLatest = () => {
    const box = boxRef.current;
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    setPendingNew(0);
  };

  const rows: ReactNode[] = [];
  let lastDay: string | null = null;
  let lastSender: string | null = null;
  let lastItemAt = 0;
  const selfId = snap.self ? snap.self.id : '';
  for (const item of snap.timeline) {
    const key = dayKey(item.at);
    if (key !== lastDay) {
      lastDay = key; lastSender = null; lastItemAt = 0;
      rows.push(<div key={'day-' + key + '-' + item.id} className="day-sep">{formatDay(item.at)}</div>);
    }
    if (item.kind === 'text') {
      if (item.image || parseImageDataUrl(item.text)) {
        rows.push(<ImageMessage key={item.id} item={item} isOut={item.fromId === selfId} />);
        lastSender = null; lastItemAt = 0;
        continue;
      }
      const continuation = item.fromId === lastSender && item.at - lastItemAt < 300000;
      rows.push(<MessageRow key={item.id} item={item} selfId={selfId} continuation={continuation} />);
      lastSender = item.fromId; lastItemAt = item.at;
    } else {
      rows.push(<FileCard key={item.id} item={item} store={store} />);
      lastSender = null; lastItemAt = item.at;
    }
  }

  return (
    <div className="messages-wrap">
      <div id="messages" className="messages" role="log" aria-label="聊天消息" aria-live="polite"
        aria-relevant="additions" ref={boxRef} onScroll={onScroll}>
        {rows}
      </div>
      <div id="empty" className="empty" hidden={snap.timeline.length > 0}>
        <div className="empty-mark" aria-hidden="true"><BrandMark size={34} /></div>
        <p className="empty-title">还没有消息</p>
        <p className="empty-text">房间已经开着。在下面说第一句话，或者把文件拖进来，直接送到同事的浏览器。</p>
      </div>
      <button id="jump-latest" type="button" className="jump-btn" hidden={pendingNew === 0} onClick={jumpLatest}>
        {pendingNew > 0 ? '回到最新 · ' + pendingNew + ' 条' : '回到最新'}
      </button>
    </div>
  );
}
