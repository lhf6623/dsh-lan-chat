// DropOverlay: full-window target while files are dragged anywhere over the chat app.
import { Upload } from 'lucide-react';
import type { ChatSnapshot } from '../lib/chat-types';

export function DropOverlay({ snap }: { snap: ChatSnapshot }) {
  const others = snap.clients.filter((client) => client.id !== (snap.self ? snap.self.id : ''));
  const selected = snap.fileTarget && snap.fileTarget !== 'all'
    ? others.find((client) => client.id === snap.fileTarget)
    : null;
  const noRecipients = others.length === 0;
  const target = noRecipients
    ? '图片会先进入输入区；普通文件暂无其他在线接收者'
    : selected
      ? '图片会先进入输入区；普通文件发给 ' + selected.name
      : '图片会先进入输入区；普通文件发给所有在线成员（' + others.length + '）';

  return (
    <div id="drop-hint" className="drop-hint" role="status" aria-live="polite" hidden={!snap.dropActive}>
      <div className="drop-card">
        <span className="drop-icon" aria-hidden="true"><Upload size={26} strokeWidth={1.8} /></span>
        <strong className="drop-title">{noRecipients ? '松手把文件放进聊天' : '松手添加图片或发送文件'}</strong>
        <span className="drop-target">{target}</span>
      </div>
    </div>
  );
}
