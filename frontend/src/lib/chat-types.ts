// Shared types for the React chat client. Field names mirror the Hub wire contract.
export interface ChatClient { id: string; name: string; ip: string; joinedAt: unknown; online: boolean }

export interface TextItem {
  kind: 'text';
  id: string;
  at: number;
  fromId: string;
  fromName: string;
  text: string;
  // 图片作为普通文本消息发送：text 是 data URL，image 保存展示名与 MIME。
  image?: { name: string; mime: string };
  // 图片消息可附一段在输入框里输入的说明文字。
  caption?: string;
}

export interface DraftImage {
  id: string;
  name: string;
  mime: string;
  dataUrl: string;
  bytes: number;
}

export type FileStatus = 'offered' | 'accepted' | 'connecting' | 'transferring' | 'finishing' | 'completed' | 'rejected' | 'canceled' | 'failed';

export interface FileItem {
  kind: 'file';
  id: string;
  at: number;
  transferId: string;
  direction: 'in' | 'out';
  peerId: string;
  peerName: string;
  fromId: string;
  fromName: string;
  name: string;
  size: number;
  mime: string;
  status: FileStatus;
  transport: 'p2p' | 'relay';
  transferred: number;
  speed: number;
  saved: string;
  error: string;
}

export type ChatItem = TextItem | FileItem;

export interface ChatToast { id: string; message: string; kind: string }

export interface ChatSnapshot {
  name: string;
  self: { id: string; name: string } | null;
  room: unknown;
  clients: ChatClient[];
  limits: { maxMessageChars: number; maxFileBytes: number; maxImageBytes: number };
  timeline: ChatItem[];
  appVisible: boolean;
  gateBusy: boolean;
  gateLabel: string;
  gateError: string;
  conn: { state: string; text: string };
  sending: boolean;
  draftImages: DraftImage[];
  draftImagesReading: boolean;
  fileTarget: string;
  peopleOpen: boolean;
  renameOpen: boolean;
  renameBusy: boolean;
  renameError: string;
  dropActive: boolean;
  toasts: ChatToast[];
  scrollSignal: number;
}

export interface TimelineOptions { persist?: boolean; history?: boolean; forceScroll?: boolean }

export interface GateState { busy: boolean; label: string }
