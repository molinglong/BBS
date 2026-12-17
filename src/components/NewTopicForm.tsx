'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';
import { IconPlus } from '@/components/icons';
import AuthorAvatar from '@/components/AuthorAvatar';
import ImageUploader, {
  imageFilesFromClipboard,
  imageFilesFromDrop,
  type ImageUploaderHandle,
} from '@/components/ImageUploader';
import { MAX_ATTACHMENTS, type AttachmentView } from '@/lib/attachmentTypes';
import EmojiPicker, { insertEmojiAtCursor } from '@/components/EmojiPicker';
import DraftNote from '@/components/DraftNote';
import { isRecord, useDraft } from '@/lib/useDraft';

type Category = { id: number; name: string };

export default function NewTopicForm({
  categories,
  currentUsername = null,
}: {
  categories: Category[];
  currentUsername?: string | null;
}) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const defaultCategoryId = categories[0]?.id ?? 0;
  type TopicDraft = { categoryId: number; title: string; body: string };
  const [draft, setDraft, { restored: draftRestored, clear: clearDraftState }] = useDraft<TopicDraft>(
    'topic',
    { categoryId: defaultCategoryId, title: '', body: '' },
    {
      validate: (d): d is TopicDraft =>
        isRecord(d) &&
        typeof d.categoryId === 'number' &&
        typeof d.title === 'string' &&
        typeof d.body === 'string',
      isBlank: (d) => !d.title.trim() && !d.body.trim() && d.categoryId === defaultCategoryId,
    }
  );
  const { categoryId, title, body } = draft;
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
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
    if (uploading) {
      setError('图片还在上传中，请稍候再发布');
      return;
    }
    setSubmitting(true);
    try {
      const capToken = await capRef.current?.ask();
      if (!capToken) return;
      const res = await fetch('/api/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryId,
          authorName: username,
          title,
          body,
          hp,
          elapsedMs: Date.now() - startedAt.current,
          capToken,
          ...(isUser ? { attachmentIds: attachments.map((a) => a.id) } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '发布失败，请稍后再试');
        return;
      }
      if (!isUser) {
        localStorage.setItem('luntan:username', username.trim());
        localStorage.setItem(`luntan:edit:topic:${data.id}`, data.editToken);
      }
      clearDraftState();
      router.push(`/t/${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      className={`form-grid${isUser && dragOver ? ' is-dragover' : ''}`}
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
      {draftRestored && (
        <div className="form-row">
          <div />
          <DraftNote onClear={clearDraftState} />
        </div>
      )}
      <div className="form-row">
        <label htmlFor="nt-category">板块</label>
        <div className="form-control-narrow">
          <select
            id="nt-category"
            value={categoryId}
            onChange={(e) => setDraft((d) => ({ ...d, categoryId: Number(e.target.value) }))}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isUser ? (
        <div className="form-row">
          <span className="form-label">作者</span>
          <div className="auth-identity">
            <AuthorAvatar name={currentUsername} isUser className="avatar-sm" />
            <span>{currentUsername}</span>
          </div>
        </div>
      ) : (
        <div className="form-row">
          <label htmlFor="nt-username">用户名</label>
          <div className="form-control-narrow">
            <input
              id="nt-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={20}
              placeholder="随便起个名字，浏览器会记住"
              autoComplete="off"
              required
            />
          </div>
        </div>
      )}

      <div className="form-row">
        <label htmlFor="nt-title">标题</label>
        <div>
          <input
            id="nt-title"
            type="text"
            value={title}
            onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
            maxLength={80}
            placeholder="2-80 个字"
            required
          />
        </div>
      </div>

      <div className="form-row">
        <label htmlFor="nt-body">内容</label>
        <div>
          <textarea
            id="nt-body"
            ref={bodyRef}
            value={body}
            onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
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
            maxLength={10000}
            rows={10}
            placeholder="写点什么……（最多 10000 字）"
            required
          />
          <div className="composer-tools">
            <EmojiPicker
              placement="down"
              onPick={(emoji) =>
                insertEmojiAtCursor(bodyRef.current, emoji, body, (next) =>
                  setDraft((d) => ({ ...d, body: next }))
                )
              }
            />
          </div>
        </div>
      </div>

      {isUser && (
        <div className="form-row">
          <span className="form-label">图片</span>
          <div>
            <ImageUploader
              ref={uploaderRef}
              max={MAX_ATTACHMENTS}
              onChange={setAttachments}
              onBusyChange={setUploading}
            />
          </div>
        </div>
      )}

      <div className="hp-field" aria-hidden="true">
        <label htmlFor="nt-hp">网站</label>
        <input id="nt-hp" type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" />
      </div>

      {error && (
        <div className="form-row">
          <div />
          <p className="form-error">{error}</p>
        </div>
      )}

      <div className="form-row">
        <div />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <IconPlus /> {submitting ? '发布中…' : '发布帖子'}
          </button>
        </div>
      </div>

      <CapModal ref={capRef} />
    </form>
  );
}
