// Shared remote-control wire types, error text and pure helpers.
export type RemotePhase = 'closed' | 'loading' | 'intro' | 'requesting' | 'waiting' | 'session';
export type IntroKind = 'loading' | 'idle' | 'disabled' | 'unsupported' | 'error' | 'host';

export interface RemoteDisplay { id: string; label: string; width: number; height: number; primary: boolean }
export interface RemoteSession { id: string; control: boolean; startedAt?: unknown; displayId: string }
export interface RemoteRequest { id?: string; [key: string]: unknown }
export interface RemoteConnection { kind: 'connecting' | 'online' | 'retrying'; text: string }
export interface RemoteSnapshot {
  phase: RemotePhase;
  introKind: IntroKind;
  enabled: boolean;
  request: RemoteRequest | null;
  session: RemoteSession | null;
  error: string;
  connection: RemoteConnection;
  displays: RemoteDisplay[];
  displayBusy: boolean;
  pendingDisplayId: string;
  waitingBusy: boolean;
  leaving: boolean;
  hasFrame: boolean;
}

export interface RemoteDeps {
  notify?: (message: string, kind?: string) => void;
}

export const STATUS_POLL_MS = 1000;
export const EMPTY_POLL_DELAY_MS = 60;
export const RETRY_BASE_MS = 600;
export const RETRY_MAX_MS = 5000;

export const ERROR_TEXT: Record<string, string> = {
  'remote-disabled': '电脑未开启远程控制',
  'remote-unsupported': '当前系统不支持远程控制',
  'remote-self': '当前浏览器就在主机上，不能控制这台电脑',
  'remote-busy': '已有远程控制会话或请求',
  'too-many-requests': '请求过多，请稍后再试',
  'remote-not-active': '远程会话已结束',
  'remote-ended': '远程会话已结束',
  'control-not-allowed': '当前仅可观看',
  'bad-input': '输入无效',
  'too-fast': '操作过于频繁，请稍后再试',
  'input-unavailable': '本机键鼠控制不可用',
  'capture-failed': '屏幕采集失败',
  'not-joined': '尚未加入聊天室，请刷新页面后重试',
  'forbidden': '服务器拒绝了这次请求',
  'not-found': '远程控制接口不可用',
  'method-not-allowed': '服务器不接受这个请求',
  'bad-json': '请求格式不正确',
};

export const NON_TERMINAL_SCREEN_ERRORS = new Set([
  'capture-failed', 'too-fast', 'too-many-requests', 'input-unavailable', 'internal', 'internal-error', 'server-error',
]);
export const TERMINAL_INPUT_ERRORS = new Set([
  'remote-not-active', 'remote-ended', 'remote-disabled', 'remote-unsupported', 'remote-self', 'forbidden', 'not-joined', 'not-found', 'method-not-allowed',
]);
export const FATAL_STATUS_ERRORS = new Set([
  'remote-disabled', 'remote-unsupported', 'forbidden', 'not-joined', 'not-found', 'method-not-allowed',
]);

export function describeRemoteError(error: unknown): string {
  if (!error) return '操作失败，请稍后重试';
  const err = error as { code?: string; message?: string };
  const code = typeof err.code === 'string' ? err.code : '';
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  const message = typeof err.message === 'string' ? err.message : String(error);
  if (ERROR_TEXT[message]) return ERROR_TEXT[message];
  if (message === 'Failed to fetch' || message === 'Load failed' || message === 'NetworkError when attempting to fetch resource.') {
    return '无法连接服务器，请检查网络后重试';
  }
  if (message.indexOf('HTTP ') === 0) return '服务器返回错误（' + message + '）';
  return message || '操作失败，请稍后重试';
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function round4(value: number): number {
  return Math.round(clamp01(value) * 10000) / 10000;
}

export function normalizeDisplays(input: unknown): RemoteDisplay[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: RemoteDisplay[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = item.id != null ? String(item.id) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: typeof item.label === 'string' && item.label ? item.label : '显示器 ' + (out.length + 1),
      width: Number(item.width) || 0,
      height: Number(item.height) || 0,
      primary: item.primary === true,
    });
  }
  return out;
}

export function displayOptionText(display: RemoteDisplay, index: number): string {
  const name = display.label || ('显示器 ' + (index + 1));
  const prefix = display.primary ? '主显示器 · ' : '';
  const size = display.width > 0 && display.height > 0 ? ' · ' + display.width + '×' + display.height : '';
  return prefix + name + size;
}

export function sessionFrom(source: unknown, previous: RemoteSession | null): RemoteSession {
  const next = source && typeof source === 'object' ? source as Record<string, unknown> : {};
  const prev = previous && typeof previous === 'object' ? previous : {} as RemoteSession;
  return {
    id: next.id != null ? String(next.id) : prev.id != null ? String(prev.id) : '',
    control: next.control !== undefined ? next.control === true : prev.control === true,
    startedAt: next.startedAt !== undefined ? next.startedAt : prev.startedAt,
    displayId: next.displayId != null ? String(next.displayId) : prev.displayId != null ? String(prev.displayId) : '',
  };
}
