'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconPause, IconPlay } from '@/components/icons';

export default function AdminReadonlyToggle({ readOnly }: { readOnly: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function toggle() {
    if (busy) return;
    if (!readOnly && !window.confirm('确定开启只读维护？开启后所有访客将无法发帖/回复/编辑。')) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ readonly: !readOnly }),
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
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <button
        type="button"
        className={`btn btn-small${readOnly ? ' btn-primary' : ' btn-danger'}`}
        disabled={busy}
        onClick={toggle}
      >
        {readOnly ? <IconPlay /> : <IconPause />}
        {busy ? '处理中…' : readOnly ? '恢复正常发帖' : '开启只读维护'}
      </button>
      {error && <span className="form-error">{error}</span>}
    </span>
  );
}
