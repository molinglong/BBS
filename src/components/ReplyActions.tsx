'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { IconEdit, IconTrash } from '@/components/icons';

const EDIT_WINDOW_MS = 15 * 60 * 1000;

type Props = {
  replyId: number;
  body: string;
  createdAt: string;
  isAdmin: boolean;
  isOwner: boolean;
  readOnly?: boolean;
};

export default function ReplyActions(props: Props) {
  const router = useRouter();
  const [hasToken, setHasToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(props.body);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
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
    const payload: Record<string, unknown> = { body };
    if (token && !props.isOwner) payload.editToken = token;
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
        <form className="inline-edit" onSubmit={onSaveEdit}>
          <p className="inline-edit-title">编辑回复</p>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={5000}
            rows={4}
            required
          />
          <div className="form-actions">
            <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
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
