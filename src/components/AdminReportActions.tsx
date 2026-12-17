'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconCheck, IconTrash } from '@/components/icons';

export default function AdminReportActions({
  attachmentId,
  uploaderName,
}: {
  attachmentId: number;
  uploaderName: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function act(action: 'delete_image' | 'dismiss') {
    if (busy) return;
    const confirmText =
      action === 'delete_image'
        ? `确定删除这张被举报的图片吗？图片文件会从磁盘删除，且不可恢复（上传者：${uploaderName}）。`
        : '确定忽略这张图片的全部举报吗？图片会保留。';
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attachmentId, action }),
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
      <button
        type="button"
        className="btn btn-small btn-danger"
        disabled={busy}
        onClick={() => void act('delete_image')}
      >
        <IconTrash /> 删除图片
      </button>
      <button
        type="button"
        className="btn btn-small btn-ghost"
        disabled={busy}
        onClick={() => void act('dismiss')}
      >
        <IconCheck /> 忽略
      </button>
      {error && <span className="form-error">{error}</span>}
    </div>
  );
}
