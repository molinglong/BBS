'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconCheck, IconLock, IconPin, IconRestore, IconTrash, IconUnlock } from '@/components/icons';

type Props = { topicId: number; isPinned: boolean; isLocked: boolean; isDeleted: boolean };

export default function AdminTopicActions(props: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(action: string) {
    if (busy) return;
    if (action === 'delete' && !window.confirm('确定删除这个帖子吗？')) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/topics/${props.topicId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败');
        return;
      }
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-actions">
      {!props.isDeleted && (
        <>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => send(props.isPinned ? 'unpin' : 'pin')}>
            <IconPin /> {props.isPinned ? '取消置顶' : '置顶'}
          </button>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => send(props.isLocked ? 'unlock' : 'lock')}>
            {props.isLocked ? <IconUnlock /> : <IconLock />} {props.isLocked ? '解锁' : '锁定'}
          </button>
          <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => send('delete')}>
            <IconTrash /> 删除
          </button>
        </>
      )}
      {props.isDeleted && (
        <button type="button" className="btn btn-small" disabled={busy} onClick={() => send('restore')}>
          <IconRestore /> 恢复
        </button>
      )}
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
