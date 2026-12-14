// Toasts: transient notifications from the chat store.
import type { ChatToast } from '../lib/chat-types';

export function Toasts({ toasts }: { toasts: ChatToast[] }) {
  return (
    <div id="toasts" className="toasts" aria-live="assertive">
      {toasts.map((toast) => <div key={toast.id} className={'toast ' + toast.kind}>{toast.message}</div>)}
    </div>
  );
}
