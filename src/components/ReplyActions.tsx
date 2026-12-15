'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

type Props = { replyId: number; body: string; isAdmin: boolean };

export default function ReplyActions(props: Props) {
  const router = useRouter();
  const [hasToken, setHasToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(props.body);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setHasToken(!!localStorage.getItem(`luntan:edit:reply:${props.replyId}`));
  }, [props.replyId]);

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
    if (!token) return;
    const success = await send({ editToken: token, body });
    if (success) {
      setEditing(false);
      router.refresh();
    }
  }

  async function onDelete() {
    if (!window.confirm('确定删除这条回复吗？')) return;
    let payload: Record<string, unknown>;
    if (hasToken) {
      const token = localStorage.getItem(`luntan:edit:reply:${props.replyId}`);
      if (!token) return;
      payload = { action: 'delete', editToken: token };
    } else if (props.isAdmin) {
      payload = { action: 'delete' };
    } else {
      return;
    }
    const success = await send(payload);
    if (success) router.refresh();
  }

  const canDelete = hasToken || props.isAdmin;

  return (
    <div className="reply-actions">
      {hasToken && !editing && (
        <button
          type="button"
          className="btn btn-small btn-ghost"
          disabled={busy}
          onClick={() => {
            setBody(props.body);
            setError('');
            setEditing(true);
          }}
        >
          编辑
        </button>
      )}
      {canDelete && !editing && (
        <button type="button" className="btn btn-small btn-ghost btn-danger-text" disabled={busy} onClick={onDelete}>
          删除
        </button>
      )}
      {editing && (
        <form className="inline-edit" onSubmit={onSaveEdit}>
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
