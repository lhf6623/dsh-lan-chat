// Shared types for the React chat client. Field names mirror the Hub wire contract.
export interface ChatClient { id: string; name: string; ip: string; joinedAt: unknown; online: boolean }

export interface TextItem {
  kind: 'text';
  id: string;
  at: number;
  fromId: string;
  fromName: string;
  text: string;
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
  limits: { maxMessageChars: number; maxFileBytes: number };
  timeline: ChatItem[];
  appVisible: boolean;
  gateBusy: boolean;
  gateLabel: string;
  gateError: string;
  conn: { state: string; text: string };
  sending: boolean;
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
