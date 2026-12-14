// Remote-control HTTP helpers (same-origin only).
export const REMOTE_BASE = '/api/chat/remote';

export type RemoteApiError = Error & { status?: number; code?: string };

export async function readApiResponse(response: Response): Promise<any> {
  let payload: any = null;
  const type = response.headers.get('content-type') || '';
  if (type.indexOf('application/json') >= 0) {
    payload = await response.json().catch(() => null);
  } else if (!response.ok) {
    payload = await response.json().catch(() => null);
  }
  if (!response.ok || (payload && payload.ok === false)) {
    const code = payload && typeof payload.error === 'string' ? payload.error : '';
    const error = new Error(code || ('HTTP ' + response.status)) as RemoteApiError;
    error.status = response.status;
    if (code) error.code = code;
    throw error;
  }
  if (!payload) throw new Error('服务器返回了无效的响应');
  return payload;
}

export async function apiGet(path: string): Promise<any> {
  const response = await fetch(REMOTE_BASE + path, {
    method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' },
  });
  return readApiResponse(response);
}

export async function apiPost(path: string, body: unknown): Promise<any> {
  const response = await fetch(REMOTE_BASE + path, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body == null ? {} : body),
  });
  return readApiResponse(response);
}
