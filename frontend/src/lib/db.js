// IndexedDB：保存聊天文本（图片消息的 base64 data URL 也作为文本）和普通文件元数据；
// 普通文件的文件字节不保存。
const DB_NAME = 'lan-chat';
const DB_VERSION = 1;
const MESSAGE_STORE = 'messages';
const FILE_STORE = 'files';

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(MESSAGE_STORE)) {
        const messages = db.createObjectStore(MESSAGE_STORE, { keyPath: 'id' });
        messages.createIndex('at', 'at');
      }
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        const files = db.createObjectStore(FILE_STORE, { keyPath: 'id' });
        files.createIndex('at', 'at');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB 打开失败'));
    request.onblocked = () => reject(new Error('IndexedDB 被其他页面占用'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

function readAll(storeName) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
    request.onerror = () => reject(request.error || new Error('读取本地记录失败'));
  }));
}

function putRecords(storeName, records) {
  if (!Array.isArray(records) || records.length === 0) return Promise.resolve();
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    for (const record of records) store.put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('写入本地记录失败'));
    tx.onabort = () => reject(tx.error || new Error('写入本地记录被取消'));
  }));
}

function textRecord(item) {
  return {
    id: String(item.id),
    at: Number(item.at) || Date.now(),
    fromId: String(item.fromId == null ? 'unknown' : item.fromId),
    fromName: String(item.fromName == null ? '未知' : item.fromName),
    text: String(item.text == null ? '' : item.text),
    ...(item.image ? { imageName: item.image.name } : {}),
    ...(item.caption ? { caption: String(item.caption) } : {}),
  };
}

function fileRecord(item) {
  return {
    id: String(item.id),
    at: Number(item.at) || Date.now(),
    direction: item.direction === 'in' ? 'in' : 'out',
    peerId: String(item.peerId == null ? '' : item.peerId),
    peerName: String(item.peerName == null ? '同事' : item.peerName),
    fromId: String(item.fromId == null ? '' : item.fromId),
    fromName: String(item.fromName == null ? '' : item.fromName),
    name: String(item.name == null ? '未命名文件' : item.name),
    size: Number(item.size) || 0,
    mime: String(item.mime == null ? 'application/octet-stream' : item.mime),
    status: String(item.status == null ? 'failed' : item.status),
    transport: item.transport === 'relay' ? 'relay' : 'p2p',
    transferred: Number(item.transferred) || 0,
    saved: String(item.saved == null ? '' : item.saved),
    error: String(item.error == null ? '' : item.error),
  };
}

export function loadMessages() {
  return readAll(MESSAGE_STORE);
}

export function saveMessages(items) {
  const records = Array.isArray(items) ? items.filter((item) => item && item.kind !== 'file').map(textRecord) : [];
  return putRecords(MESSAGE_STORE, records);
}

export function clearMessages() {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(MESSAGE_STORE, 'readwrite');
    tx.objectStore(MESSAGE_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('清空本地记录失败'));
    tx.onabort = () => reject(tx.error || new Error('清空本地记录被取消'));
  }));
}

export function deleteMessages(ids) {
  const list = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && id) : [];
  if (list.length === 0) return Promise.resolve();
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(MESSAGE_STORE, 'readwrite');
    const messages = tx.objectStore(MESSAGE_STORE);
    for (const id of list) messages.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('删除旧消息失败'));
    tx.onabort = () => reject(tx.error || new Error('删除旧消息被取消'));
  }));
}

export function loadFiles() {
  return readAll(FILE_STORE);
}

export function saveFile(item) {
  if (!item || !item.id) return Promise.resolve();
  return putRecords(FILE_STORE, [fileRecord(item)]);
}
