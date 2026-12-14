// ChatStore actions that depend on the full timeline/file class, plus the public export.
import * as store from '../db.js';
import { describeError, sendText } from '../api.js';
import { cleanName, normalizeMessage } from '../normalize';
import { storeClearedAt } from './base';
import { ChatStoreTimeline } from './timeline';

export interface SendResult { ok: boolean }

export class ChatStore extends ChatStoreTimeline {
  async sendMessage(text: string): Promise<SendResult> {
    if (this.sending) return { ok: false };
    const trimmed = text.trim();
    if (!trimmed) return { ok: false };
    if (!this.self) { this.toast('还没有加入聊天', 'warn'); return { ok: false }; }
    const maxChars = this.getMaxMessageChars();
    if (trimmed.length > maxChars) { this.toast('消息不能超过 ' + maxChars + ' 个字符', 'warn'); return { ok: false }; }
    this.sending = true;
    this.emit();
    try {
      const raw = await sendText(trimmed);
      const item = raw ? normalizeMessage(raw) : null;
      if (item) this.addTimelineItems([item], { persist: true, forceScroll: true });
      else { this.scrollSignal += 1; this.emit(); }
      return { ok: true };
    } catch (error) {
      this.toast('发送失败：' + describeError(error), 'error');
      return { ok: false };
    } finally {
      this.sending = false;
      this.emit();
    }
  }

  async rename(rawName: string): Promise<void> {
    if (this.renameBusy) return;
    let name: string;
    try { name = cleanName(rawName); } catch (error) { this.renameError = (error as Error).message; this.emit(); return; }
    if (name === this.name) { this.renameOpen = false; this.emit(); return; }
    this.renameBusy = true; this.renameError = ''; this.emit();
    try {
      await this.joinWithName(name);
      this.renameOpen = false;
      this.toast('昵称已更新', 'success');
    } catch (error) {
      this.renameError = describeError(error);
    } finally {
      this.renameBusy = false; this.emit();
    }
  }

  async clearLocalHistory(): Promise<void> {
    const hasText = this.timeline.some((item) => item.kind === 'text');
    if (!hasText) { this.toast('本机没有文字记录可清空', 'info'); return; }
    const confirmed = window.confirm('清空这个浏览器保存的文字聊天记录？只影响本机，不会撤回已经发出的消息。');
    if (!confirmed) return;
    try { await store.clearMessages(); } catch (error) { this.toast('清空失败：' + describeError(error), 'error'); return; }
    const now = Date.now();
    this.clearedAt = now;
    storeClearedAt(now);
    const keep = [];
    for (const item of this.timeline) {
      if (item.kind === 'text') this.items.delete(item.id);
      else keep.push(item);
    }
    this.timeline = keep;
    this.emit();
    this.toast('本地文字记录已清空', 'success');
  }
}

export type { ChatSnapshot, ChatItem, ChatClient, FileItem, TextItem, TimelineOptions, ChatToast } from '../chat-types';
