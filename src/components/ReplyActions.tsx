'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { IconEdit, IconTrash } from '@/components/icons';
import ImageUploader, {
  imageFilesFromClipboard,
  imageFilesFromDrop,
  type ImageUploaderHandle,
} from '@/components/ImageUploader';
import { MAX_ATTACHMENTS, type AttachmentView } from '@/lib/attachmentTypes';
import EmojiPicker, { insertEmojiAtCursor } from '@/components/EmojiPicker';

const EDIT_WINDOW_MS = 15 * 60 * 1000;

type Props = {
  replyId: number;
  body: string;
  createdAt: string;
  attachments?: AttachmentView[];
  isAdmin: boolean;
  isOwner: boolean;
  readOnly?: boolean;
};

export default function ReplyActions(props: Props) {
  const router = useRouter();
  const initialAttachments = props.attachments ?? [];
  const [hasToken, setHasToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(props.body);
  const [editAtts, setEditAtts] = useState<AttachmentView[]>(initialAttachments);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const uploaderRef = useRef<ImageUploaderHandle | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const canEdit = !props.readOnly && (hasToken || props.isOwner);
  const canDelete = props.isAdmin || (!props.readOnly && props.isOwner);

  useEffect(() => {
    const key = `luntan:edit:reply:${props.replyId}`;
    const token = localStorage.getItem(key);
    if (!token) {
      setHasToken(false);
      return;
    }
    const createdMs = new Date(props.createdAt).getTime();
    const remaining = createdMs + EDIT_WINDOW_MS - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) {
      localStorage.removeItem(key);
      setHasToken(false);
      return;
    }
    setHasToken(true);
    const timer = window.setTimeout(() => {
      localStorage.removeItem(key);
      setHasToken(false);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [props.replyId, props.createdAt]);

  async function send(payload: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/replies/${props.replyId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return false;
      }
      return true;
    } catch {
      setError('网络错误，请重试');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onSaveEdit(e: FormEvent) {
    e.preventDefault();
    const token = localStorage.getItem(`luntan:edit:reply:${props.replyId}`);
    if (!token && !props.isOwner) return;
    if (props.isOwner && uploading) {
      setError('图片还在上传中，请稍候再保存');
      return;
    }
    const payload: Record<string, unknown> = { body };
    if (token && !props.isOwner) payload.editToken = token;
    if (props.isOwner) payload.attachmentIds = editAtts.map((a) => a.id);
    const success = await send(payload);
    if (success) {
      setEditing(false);
      router.refresh();
    }
  }

  async function onDelete() {
    if (!canDelete) return;
    if (!window.confirm('确定删除这条回复吗？')) return;
    const success = await send({ action: 'delete' });
    if (success) router.refresh();
  }

  return (
    <div className="reply-actions">
      {canEdit && !editing && (
        <button
          type="button"
          className="btn btn-small btn-ghost"
          disabled={busy}
          title="编辑"
          aria-label="编辑"
          onClick={() => {
            setBody(props.body);
            setEditAtts(initialAttachments);
            setUploading(false);
            setDragOver(false);
            setError('');
            setEditing(true);
          }}
        >
          <IconEdit />
        </button>
      )}
      {canDelete && !editing && (
        <button
          type="button"
          className="btn btn-small btn-ghost btn-danger-text"
          disabled={busy}
          title="删除"
          aria-label="删除"
          onClick={onDelete}
        >
          <IconTrash />
        </button>
      )}
      {editing && (
        <form
          className={`inline-edit${props.isOwner && dragOver ? ' is-dragover' : ''}`}
          onSubmit={onSaveEdit}
          onDragOver={
            props.isOwner
              ? (e) => {
                  if (e.dataTransfer?.types?.includes('Files')) {
                    e.preventDefault();
                    setDragOver(true);
                  }
                }
              : undefined
          }
          onDragLeave={
            props.isOwner
              ? (e) => {
                  const rt = e.relatedTarget as Node | null;
                  if (!rt || !e.currentTarget.contains(rt)) setDragOver(false);
                }
              : undefined
          }
          onDrop={
            props.isOwner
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
          <p className="inline-edit-title">编辑回复</p>
          <textarea
            ref={bodyRef}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onPaste={
              props.isOwner
                ? (e) => {
                    const files = imageFilesFromClipboard(e);
                    if (files.length > 0) {
                      e.preventDefault();
                      uploaderRef.current?.addFiles(files);
                    }
                  }
                : undefined
            }
            maxLength={5000}
            rows={4}
            required
          />
          <div className="composer-tools">
            <EmojiPicker
              placement="down"
              onPick={(emoji) => insertEmojiAtCursor(bodyRef.current, emoji, body, setBody)}
            />
          </div>
          {props.isOwner && (
            <div className="field">
              <span className="inline-edit-label">图片</span>
              <ImageUploader
                ref={uploaderRef}
                initial={initialAttachments}
                max={MAX_ATTACHMENTS}
                onChange={setEditAtts}
                onBusyChange={setUploading}
              />
            </div>
          )}
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy || uploading}>
              {busy ? '保存中…' : '保存'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setError('');
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
