// FileCard: transfer status, progress and accept/reject/cancel actions.
import { FileText } from 'lucide-react';
import { describeError } from '../lib/api.js';
import { formatBytes } from '../lib/util.js';
import { MEMORY_WARN_BYTES, fileStatusText, hasFileSystemAccess, isActiveFileStatus } from '../lib/normalize';
import type { FileItem } from '../lib/chat-types';
import type { ChatStore } from '../lib/chat-store';

export function FileCard({ item, store }: { item: FileItem; store: ChatStore }) {
  const isOut = item.direction === 'out';
  let meta = formatBytes(item.size) + ' · ' + (isOut ? '发给 ' : '来自 ') + item.peerName;
  if (item.transport === 'relay') meta += ' · 服务器中转';
  if (item.direction === 'in' && item.size > MEMORY_WARN_BYTES && !hasFileSystemAccess()) meta += ' · 大文件会占用较多内存';
  const showsProgress = item.status === 'accepted' || item.status === 'connecting' || item.status === 'transferring'
    || item.status === 'finishing' || item.status === 'completed';
  const waiting = item.status === 'accepted' || item.status === 'connecting';
  let percent = 0;
  if (item.status === 'completed') percent = 100;
  else if (waiting) percent = 30;
  else if (item.size > 0) percent = Math.min(100, Math.round((item.transferred / item.size) * 100));

  const actions: Array<{ label: string; action: string; primary?: boolean }> = [];
  if (item.direction === 'in' && item.status === 'offered') {
    actions.push({ label: '接收', action: 'accept', primary: true });
    actions.push({ label: '拒绝', action: 'reject' });
  } else if (isActiveFileStatus(item.status)) {
    actions.push({ label: '取消', action: 'cancel' });
  }
  const runAction = (action: string) => {
    store.onFileAction(item.id, action).catch((error: unknown) => {
      store.notify('文件操作失败：' + describeError(error), 'error');
    });
  };

  return (
    <div className={'file-row' + (isOut ? ' out' : '')} data-transfer-id={item.id}>
      <article className="file-card" data-status={item.status}>
        <div className="file-glyph" aria-hidden="true"><FileText size={22} strokeWidth={1.7} /></div>
        <div className="file-main">
          <div className="file-name">{item.name}</div>
          <div className="file-meta">{meta}</div>
          <div className={'file-progress' + (waiting ? ' waiting' : '')} hidden={!showsProgress}>
            <div className="file-bar" style={{ width: percent + '%' }} />
          </div>
          <div className="file-status">{fileStatusText(item)}</div>
        </div>
        <div className="file-actions">
          {actions.map((action) => (
            <button key={action.action} type="button" className={action.primary ? 'mini-btn primary' : 'mini-btn'}
              data-file-action={action.action} data-transfer-id={item.id}
              onClick={() => runAction(action.action)}>
              {action.label}
            </button>
          ))}
        </div>
      </article>
    </div>
  );
}
