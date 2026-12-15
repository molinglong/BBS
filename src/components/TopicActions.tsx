'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

type Props = {
  topicId: number;
  title: string;
  body: string;
  isAdmin: boolean;
  isPinned: boolean;
  isLocked: boolean;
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

  useEffect(() => {
    setHasToken(!!localStorage.getItem(`luntan:edit:topic:${props.topicId}`));
  }, [props.topicId]);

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
    if (!token) return;
    const success = await send({ editToken: token, title, body });
    if (success) {
      setEditing(false);
      router.refresh();
    }
  }

  async function onAuthorDelete() {
    if (!window.confirm('确定删除这个帖子吗？')) return;
    const token = localStorage.getItem(`luntan:edit:topic:${props.topicId}`);
    if (!token) return;
    const success = await send({ action: 'delete', editToken: token });
    if (success) {
      if (props.redirectOnDelete) router.push('/');
      router.refresh();
    }
  }

  async function onAdminAction(action: string) {
    if (action === 'delete' && !window.confirm('确定删除这个帖子吗？')) return;
    const success = await send({ action });
    if (success) {
      if (action === 'delete' && props.redirectOnDelete) router.push('/');
      router.refresh();
    }
  }

  const nothingToShow = !hasToken && !props.isAdmin && !editing;

  return (
    <div className="topic-actions">
      {hasToken && !editing && (
        <>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => {
              setTitle(props.title);
              setBody(props.body);
              setError('');
              setEditing(true);
            }}
          >
            编辑
          </button>
          <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={onAuthorDelete}>
            删除
          </button>
        </>
      )}
      {props.isAdmin && (
        <>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => onAdminAction(props.isPinned ? 'unpin' : 'pin')}
          >
            {props.isPinned ? '取消置顶' : '置顶'}
          </button>
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => onAdminAction(props.isLocked ? 'unlock' : 'lock')}
          >
            {props.isLocked ? '解锁' : '锁定'}
          </button>
          <button
            type="button"
            className="btn btn-small btn-danger"
            disabled={busy}
            onClick={() => onAdminAction('delete')}
          >
            删除
          </button>
        </>
      )}
      {editing && (
        <form className="inline-edit" onSubmit={onSaveEdit}>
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
      {!nothingToShow && error && <p className="form-error">{error}</p>}
      {!nothingToShow && !editing && !hasToken && !props.isAdmin ? null : null}
    </div>
  );
}
