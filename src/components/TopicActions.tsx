'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { IconCheck, IconEdit, IconLock, IconPin, IconTrash, IconUnlock } from '@/components/icons';

const EDIT_WINDOW_MS = 15 * 60 * 1000;

type Props = {
  topicId: number;
  title: string;
  body: string;
  createdAt: string;
  isAdmin: boolean;
  isOwner: boolean;
  isPinned: boolean;
  isLocked: boolean;
  isPending: boolean;
  readOnly?: boolean;
  redirectOnDelete?: boolean;
};

export default function TopicActions(props: Props) {
  const router = useRouter();
  const [hasToken, setHasToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(props.title);
  const [body, setBody] = useState(props.body);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const canEdit = !props.readOnly && (hasToken || props.isOwner);
  const canDelete = props.isAdmin || (!props.readOnly && props.isOwner);

  useEffect(() => {
    const key = `luntan:edit:topic:${props.topicId}`;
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
  }, [props.topicId, props.createdAt]);

  async function send(payload: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/topics/${props.topicId}`, {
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
    const token = localStorage.getItem(`luntan:edit:topic:${props.topicId}`);
    if (!token && !props.isOwner) return;
    const payload: Record<string, unknown> = { title, body };
    if (token && !props.isOwner) payload.editToken = token;
    const success = await send(payload);
    if (success) {
      setEditing(false);
      router.refresh();
    }
  }

  async function onAction(action: string) {
    if (action === 'delete' && !window.confirm('确定删除这个帖子吗？')) return;
    const success = await send({ action });
    if (success) {
      if (action === 'delete' && props.redirectOnDelete) router.push('/');
      router.refresh();
    }
  }

  return (
    <div className="topic-actions">
      {canEdit && !editing && (
        <button
          type="button"
          className="btn btn-ghost"
          disabled={busy}
          title="编辑"
          aria-label="编辑"
          onClick={() => {
            setTitle(props.title);
            setBody(props.body);
            setError('');
            setEditing(true);
          }}
        >
          <IconEdit />
        </button>
      )}
      {props.isAdmin && !editing && (
        <>
          {props.isPending && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              title="通过审核"
              aria-label="通过审核"
              onClick={() => onAction('approve')}
            >
              <IconCheck />
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            title={props.isPinned ? '取消置顶' : '置顶'}
            aria-label={props.isPinned ? '取消置顶' : '置顶'}
            onClick={() => onAction(props.isPinned ? 'unpin' : 'pin')}
          >
            <IconPin />
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            title={props.isLocked ? '解锁' : '锁定'}
            aria-label={props.isLocked ? '解锁' : '锁定'}
            onClick={() => onAction(props.isLocked ? 'unlock' : 'lock')}
          >
            {props.isLocked ? <IconUnlock /> : <IconLock />}
          </button>
        </>
      )}
      {canDelete && !editing && (
        <button
          type="button"
          className="btn btn-ghost btn-danger-text"
          disabled={busy}
          title="删除"
          aria-label="删除"
          onClick={() => onAction('delete')}
        >
          <IconTrash />
        </button>
      )}
      {editing && (
        <form className="inline-edit" onSubmit={onSaveEdit}>
          <p className="inline-edit-title">编辑帖子</p>
          <div className="field">
            <label htmlFor="te-title">标题</label>
            <input
              id="te-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="te-body">内容</label>
            <textarea
              id="te-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={10000}
              rows={8}
              required
            />
          </div>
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
