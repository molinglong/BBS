'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconBan, IconTrash } from '@/components/icons';

export default function AdminIpActions({ ip }: { ip: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function call(url: string, method: string, body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败');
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

  async function ban() {
    if (!window.confirm(`确定封禁 IP ${ip} 吗？（阻止其发帖/回复/编辑）`)) return;
    if (await call('/api/admin/ipban', 'POST', { ip })) router.refresh();
  }

  async function clean() {
    if (!window.confirm(`确定删除 IP ${ip} 发布的所有帖子与回复吗？`)) return;
    if (await call('/api/admin/ip-clean', 'POST', { ip })) router.refresh();
  }

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button type="button" className="btn btn-small" disabled={busy} onClick={ban}>
        <IconBan /> 封禁 IP
      </button>
      <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={clean}>
        <IconTrash /> 清内容
      </button>
      {error && <span className="form-error">{error}</span>}
    </span>
  );
}
