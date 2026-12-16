'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconCheck, IconTrash } from '@/components/icons';

export default function AdminPendingActions({ type, id }: { type: 'topic' | 'reply'; id: number }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function act(action: 'approve' | 'delete') {
    if (busy) return;
    if (action === 'delete' && !window.confirm('确定删除这条内容吗？')) return;
    setBusy(true);
    setError('');
    try {
      const url = type === 'topic' ? `/api/topics/${id}` : `/api/replies/${id}`;
      const res = await fetch(url, {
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
      <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={() => act('approve')}>
        <IconCheck /> 通过
      </button>
      <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => act('delete')}>
        <IconTrash /> 删除
      </button>
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
