'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';
import { IconReply } from '@/components/icons';
import AuthorAvatar from '@/components/AuthorAvatar';
import ImageUploader, {
  imageFilesFromClipboard,
  imageFilesFromDrop,
  type ImageUploaderHandle,
} from '@/components/ImageUploader';
import { MAX_ATTACHMENTS, type AttachmentView } from '@/lib/attachmentTypes';
import EmojiPicker, { insertEmojiAtCursor } from '@/components/EmojiPicker';
import DraftNote from '@/components/DraftNote';
import { isStringDraft, useDraft } from '@/lib/useDraft';

const REPLIES_PER_PAGE = 20;

export default function ReplyForm({
  topicId,
  currentUsername = null,
}: {
  topicId: number;
  currentUsername?: string | null;
}) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [body, setDraft, { restored: draftRestored, clear: clearDraft }] = useDraft('reply:' + topicId, '', {
    validate: isStringDraft,
    isBlank: (s) => !s.trim(),
  });
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [attachments, setAttachments] = useState<AttachmentView[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const startedAt = useRef(0);
  const capRef = useRef<CapModalHandle | null>(null);
  const uploaderRef = useRef<ImageUploaderHandle | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const isUser = !!currentUsername;

  useEffect(() => {
    startedAt.current = Date.now();
    const saved = localStorage.getItem('luntan:username');
    if (saved) setUsername(saved);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setNotice('');
    if (uploading) {
      setError('图片还在上传中，请稍候再提交');
      return;
    }
    setSubmitting(true);
    try {
      const capToken = await capRef.current?.ask();
      if (!capToken) return;
      const res = await fetch(`/api/topics/${topicId}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: username,
          body,
          hp,
          elapsedMs: Date.now() - startedAt.current,
          capToken,
          ...(isUser ? { attachmentIds: attachments.map((a) => a.id) } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '回复失败，请稍后再试');
        return;
      }
      if (!isUser) {
        localStorage.setItem('luntan:username', username.trim());
        localStorage.setItem(`luntan:edit:reply:${data.id}`, data.editToken);
      }
      clearDraft();
      uploaderRef.current?.clear();
      setAttachments([]);
      if (data.pending) {
        setNotice('回复含敏感词，已提交管理员审核，通过后显示。');
        router.refresh();
        return;
      }
      const lastPage = Math.max(1, Math.ceil((Number(data.topReplyCount ?? data.replyCount) || 0) / REPLIES_PER_PAGE));
      router.push(`/t/${topicId}?page=${lastPage}#reply-${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className={`tb-reply-section${isUser && dragOver ? ' is-dragover' : ''}`}
      onSubmit={onSubmit}
      onDragOver={
        isUser
          ? (e) => {
              if (e.dataTransfer?.types?.includes('Files')) {
                e.preventDefault();
                setDragOver(true);
              }
            }
          : undefined
      }
      onDragLeave={
        isUser
          ? (e) => {
              const rt = e.relatedTarget as Node | null;
              if (!rt || !e.currentTarget.contains(rt)) setDragOver(false);
            }
          : undefined
      }
      onDrop={
        isUser
          ? (e) => {
              if (!e.dataTransfer?.files?.length) return;
              e.preventDefault();
              setDragOver(false);
              const files = imageFilesFromDrop(e);
              if (files.length > 0) uploaderRef.current?.addFiles(files);
            }
          : undefined
      }
    >
      <h2 className="tb-reply-heading">发表回复</h2>
      <div className="reply-form-fields">
        {isUser ? (
          <div className="auth-identity">
            <AuthorAvatar name={currentUsername} isUser className="avatar-sm" />
            <span>{currentUsername}</span>
          </div>
        ) : (
          <div className="form-control-narrow">
            <input
              id="rf-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={20}
              placeholder="用户名（浏览器会记住）"
              aria-label="用户名"
              autoComplete="off"
              required
            />
          </div>
        )}
        {draftRestored && <DraftNote onClear={clearDraft} />}
        <div className="reply-composer">
          <textarea
            id="rf-body"
            ref={bodyRef}
            value={body}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={
              isUser
                ? (e) => {
                    const files = imageFilesFromClipboard(e);
                    if (files.length > 0) {
                      e.preventDefault();
                      uploaderRef.current?.addFiles(files);
                    }
                  }
                : undefined
            }
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            maxLength={5000}
            rows={4}
            placeholder="写下你的回复……"
            aria-label="回复内容"
            required
          />
          <div className="reply-composer-bar">
            <span className="reply-composer-tools">
              <EmojiPicker
                placement="up"
                onPick={(emoji) => insertEmojiAtCursor(bodyRef.current, emoji, body, setDraft)}
              />
              <span className="reply-composer-hint mono">Ctrl+Enter 发送</span>
            </span>
            <button type="submit" className="btn btn-primary btn-small" disabled={submitting}>
              <IconReply /> {submitting ? '发送中…' : '提交回复'}
            </button>
          </div>
        </div>
        {isUser && (
          <ImageUploader
            ref={uploaderRef}
            max={MAX_ATTACHMENTS}
            onChange={setAttachments}
            onBusyChange={setUploading}
          />
        )}
        <div className="hp-field" aria-hidden="true">
          <label htmlFor="rf-hp">网站</label>
          <input id="rf-hp" type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" />
        </div>
        {notice && <p className="notice notice-warn">{notice}</p>}
        {error && <p className="form-error">{error}</p>}
      </div>
      <CapModal ref={capRef} />
    </form>
  );
}
