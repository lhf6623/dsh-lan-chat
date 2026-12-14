// People list helpers shared by the top bar and the presence aside.
import type { ChatClient } from './chat-types';

export function peopleWithSelf(self: { id: string; name: string } | null, clients: ChatClient[]): ChatClient[] {
  const list = clients.slice();
  if (self && self.id && !list.some((client) => client.id === self.id)) {
    list.push({ id: self.id, name: self.name, ip: '', joinedAt: null, online: true });
  }
  list.sort((a, b) => {
    if (self && a.id === self.id) return -1;
    if (self && b.id === self.id) return 1;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
  return list;
}
