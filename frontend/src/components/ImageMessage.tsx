// ImageMessage: a normal chat message carrying an inline base64 image; saving is explicit.
import { useState } from 'react';
import { Download, Image as ImageIcon } from 'lucide-react';
import { formatBytes } from '../lib/util.js';
import { parseImageDataUrl, imageExtensionForMime } from '../lib/attachments.js';
import type { TextItem } from '../lib/chat-types';

export function ImageMessage({ item, isOut }: { item: TextItem; isOut: boolean }) {
  const [failed, setFailed] = useState('');
  const parsed = parseImageDataUrl(item.text);
  const name = item.image?.name || ('图片.' + imageExtensionForMime(parsed?.mime || 'image/png'));
  const showImage = Boolean(parsed) && failed !== item.text;
  const incomplete = Boolean(item.image) && !parsed;
  const meta = formatBytes(parsed ? parsed.bytes : 0) + ' · ' + (isOut ? '发给所有人' : '来自 ' + item.fromName);

  return (
    <div className={'file-row image-row' + (isOut ? ' out' : '')} data-message-id={item.id}>
      <figure className={'image-card' + (showImage ? '' : ' is-broken')} data-message-kind="image">
        {showImage ? (
          <div className="file-preview">
            <img src={item.text} alt={'图片：' + name} loading="lazy" decoding="async"
              onError={() => setFailed(item.text)} />
          </div>
        ) : (
          <div className="image-placeholder" role="img" aria-label="图片无法显示">
            <span className="image-placeholder-icon" aria-hidden="true"><ImageIcon size={24} strokeWidth={1.7} /></span>
            <span className="image-placeholder-text">{incomplete ? '图片内容不完整，请刷新页面或请对方重新发送' : '图片无法预览'}</span>
          </div>
        )}
        {item.caption ? <p className="image-caption">{item.caption}</p> : null}
        <figcaption className="image-body">
          <span className="image-info">
            <span className="image-name">{name}</span>
            <span className="image-meta">{meta}</span>
          </span>
          {showImage ? (
            <a className="image-download" href={item.text} download={name}
              aria-label={'下载图片：' + name}>
              <Download size={15} strokeWidth={2} aria-hidden="true" />
              <span>下载</span>
            </a>
          ) : null}
        </figcaption>
      </figure>
    </div>
  );
}
