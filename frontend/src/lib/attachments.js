// Pure browser helpers for attachments offered through drag-and-drop or clipboard paste.

const IMAGE_EXTENSION = /\.([a-z0-9]+)$/i;
const IMAGE_MIME_BY_EXTENSION = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};
const GENERIC_FILE_TYPES = new Set(['', 'application/octet-stream']);
const MESSAGE_IMAGE_MIMES = new Set([
  'image/avif', 'image/bmp', 'image/gif', 'image/jpeg', 'image/png', 'image/svg+xml', 'image/webp',
]);
const IMAGE_EXTENSION_BY_MIME = {
  'image/avif': 'avif', 'image/bmp': 'bmp', 'image/gif': 'gif', 'image/jpeg': 'jpg',
  'image/png': 'png', 'image/svg+xml': 'svg', 'image/webp': 'webp',
};
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|gif|webp|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/;
const BASE64_BODY = /^[A-Za-z0-9+/]+={0,2}$/;

export const DEFAULT_MAX_IMAGE_BYTES = 8 * 1024 * 1024;

export function imageMimeFor(name, mime) {
  const type = typeof mime === 'string' ? mime.split(';')[0].trim().toLowerCase() : '';
  if (type === 'image/jpg') return 'image/jpeg';
  if (type.startsWith('image/')) return type;
  if (!GENERIC_FILE_TYPES.has(type)) return '';
  const match = typeof name === 'string' ? IMAGE_EXTENSION.exec(name) : null;
  return match ? IMAGE_MIME_BY_EXTENSION[match[1].toLowerCase()] || '' : '';
}

export function isImageFile(name, mime) {
  return Boolean(imageMimeFor(name, mime));
}

export function isImageAttachment(file) {
  return Boolean(file) && isImageFile(file.name, file.type);
}

export function isMessageImageMime(mime) {
  return MESSAGE_IMAGE_MIMES.has(String(mime || '').toLowerCase());
}

export function isMessageImageFile(file) {
  return Boolean(file) && isMessageImageMime(imageMimeFor(file.name, file.type));
}

export function imageExtensionForMime(mime) {
  return IMAGE_EXTENSION_BY_MIME[String(mime || '').toLowerCase()] || 'png';
}

// 解析普通消息里携带的图片 data URL；只接受白名单里的栅格图与 SVG。
export function parseImageDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) return null;
  const match = IMAGE_DATA_URL.exec(value);
  if (!match) return null;
  const base64 = match[2];
  if (base64.length % 4 !== 0 || !BASE64_BODY.test(base64)) return null;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return {
    mime: match[1].toLowerCase(),
    base64,
    bytes: (base64.length / 4) * 3 - padding,
  };
}

// 旧版接收端会把普通消息文本截到 20000 字符，图片 data URL 因此可能只剩前半段；
// 先识别出“这是图片消息”，等完整消息到达后再原地修复。
export function looksLikeImageDataUrl(value) {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) return null;
  const comma = value.indexOf(',');
  if (comma < 0) return null;
  const meta = value.slice(5, comma);
  const semi = meta.indexOf(';');
  if (semi < 0) return null;
  const mime = meta.slice(0, semi).toLowerCase();
  if (meta.slice(semi + 1).toLowerCase() !== 'base64' || !isMessageImageMime(mime)) return null;
  return { mime };
}

// 浏览器端把粘贴/拖入/选择的图片读成 data URL，放进输入区等待随普通消息发送；不经过 FileTransferManager。
export function readImageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const mime = imageMimeFor(file && file.name, file && file.type);
    if (!isMessageImageMime(mime)) {
      reject(new Error('unsupported-image'));
      return;
    }
    let reader;
    try {
      reader = new FileReader();
    } catch (error) {
      reject(error);
      return;
    }
    reader.onerror = () => reject(reader.error || new Error('image-read-failed'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      if (comma < 0) {
        reject(new Error('image-read-failed'));
        return;
      }
      const dataUrl = 'data:' + mime + ';base64,' + result.slice(comma + 1);
      if (!parseImageDataUrl(dataUrl)) reject(new Error('image-read-failed'));
      else resolve(dataUrl);
    };
    reader.readAsDataURL(file);
  });
}

export function hasFileDrag(data) {
  if (!data) return false;
  try {
    const types = Array.from(data.types || []);
    if (types.some((type) => String(type).toLowerCase() === 'files')) return true;
    if (Array.from(data.files || []).length > 0) return true;
    return Array.from(data.items || []).some((item) => item && item.kind === 'file');
  } catch {
    return false;
  }
}

export function filesFromTransfer(data) {
  if (!data) return [];
  let files = [];
  try {
    files = Array.from(data.files || []);
  } catch {
    files = [];
  }
  // During dragover browsers leave files empty; Safari also fills only items on drop.
  if (files.length === 0) {
    const seen = new Set();
    try {
      for (const item of Array.from(data.items || [])) {
        if (!item || item.kind !== 'file' || typeof item.getAsFile !== 'function') continue;
        const file = item.getAsFile();
        if (!file) continue;
        const key = [file.name, file.type, file.size, file.lastModified].join('\u0000');
        if (seen.has(key)) continue;
        seen.add(key);
        files.push(file);
      }
    } catch {
      /* keep whatever the browser exposed through files */
    }
  }
  return files.filter((file) => file && typeof file.size === 'number' && typeof file.name === 'string');
}

export function imageFilesFromTransfer(data) {
  return filesFromTransfer(data).filter(isImageAttachment);
}
