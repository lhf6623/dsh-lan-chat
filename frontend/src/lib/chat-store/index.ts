// ChatStore actions that depend on the full timeline/file class, plus the public export.
import * as store from '../db.js';
import { describeError, sendText } from '../api.js';
import { cleanName } from '../normalize';
import { storeClearedAt } from './base';
import { ChatStoreTimeline } from './timeline';

export interface SendResult {
  ok: boolean;
  // 普通文字或随第一张图片发出的说明文字已经成功发出，输入框可以清空对应的文字。
  textSent?: boolean;
}

export class ChatStore extends ChatStoreTimeline {
  async sendMessage(text: string): Promise<SendResult> {
    if (this.sending || this.draftImagesReading > 0) return { ok: false };
    const trimmed = text.trim();
    const images = this.draftImages.slice();
    if (!trimmed && images.length === 0) return { ok: false };
    if (!this.self) { this.toast('还没有加入聊天', 'warn'); return { ok: false }; }
    const maxChars = this.getMaxMessageChars();
    if (trimmed.length > maxChars) { this.toast('消息不能超过 ' + maxChars + ' 个字符', 'warn'); return { ok: false }; }
    this.sending = true;
    this.emit();
    try {
      if (images.length === 0) {
        const raw = await sendText(trimmed);
        if (raw) this.addTimelineItems([raw], { persist: true, forceScroll: true });
        else { this.scrollSignal += 1; this.emit(); }
        return { ok: true, textSent: true };
      }
      // 图片走普通消息接口：每张图片是一条 base64 文本消息。
      // 输入框里的说明文字只随第一张发送，避免一组图片重复附带同一段说明。
      let textSent = false;
      for (let index = 0; index < images.length; index += 1) {
        const image = images[index];
        const caption = index === 0 && trimmed ? trimmed : undefined;
        let raw;
        try {
          raw = await sendText(image.dataUrl, image.name, caption);
        } catch (error) {
          this.draftImages = this.draftImages.filter((item) => images.slice(index).some((pending) => pending.id === item.id));
          this.toast('图片发送失败：' + describeError(error), 'error');
          return { ok: false, textSent };
        }
        if (raw) this.addTimelineItems([raw], { persist: true, forceScroll: true });
        else { this.scrollSignal += 1; this.emit(); }
        if (caption) textSent = true;
        this.draftImages = this.draftImages.filter((item) => item.id !== image.id);
        this.emit();
      }
      return { ok: true, textSent };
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
    if (!hasText) { this.toast('本机没有聊天记录可清空', 'info'); return; }
    const confirmed = window.confirm('清空这个浏览器保存的聊天记录（包括图片消息）？只影响本机，不会撤回已经发出的消息。');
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
    this.toast('本地聊天记录已清空', 'success');
  }
}

export type { ChatSnapshot, ChatItem, ChatClient, FileItem, TextItem, TimelineOptions, ChatToast } from '../chat-types';
