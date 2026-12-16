'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { IconBan, IconCheck } from '@/components/icons';

export type BanItem = { ip: string; reason: string; created_at: string; expires_at: string | null };

export default function AdminBans({ bans }: { bans: BanItem[] }) {
  const router = useRouter();
  const [ip, setIp] = useState('');
  const [reason, setReason] = useState('');
  const [hours, setHours] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function add(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const body: Record<string, unknown> = { ip, reason };
      if (hours.trim()) body.hours = Number(hours);
      const res = await fetch('/api/admin/ipban', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败');
        return;
      }
      setIp('');
      setReason('');
      setHours('');
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function remove(target: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/ipban', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ip: target }),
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
    <div>
      <form className="admin-actions" style={{ gap: 8, flexWrap: 'wrap', marginTop: 12 }} onSubmit={add}>
        <input
          type="text"
          value={ip}
          onChange={(e) => setIp(e.target.value)}
          placeholder="要封禁的 IP（如 1.2.3.4）"
          style={{ maxWidth: 220 }}
          required
        />
        <input
          type="text"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="原因（可选）"
          style={{ maxWidth: 200 }}
        />
        <input
          type="text"
          value={hours}
          onChange={(e) => setHours(e.target.value)}
          placeholder="时长小时（留空=永久）"
          style={{ maxWidth: 180 }}
        />
        <button type="submit" className="btn btn-small btn-primary" disabled={busy || !ip.trim()}>
          <IconBan /> 封禁 IP
        </button>
      </form>
      {error && <p className="form-error">{error}</p>}
      {bans.length === 0 ? (
        <p className="hint" style={{ marginTop: 10 }}>当前没有封禁中的 IP。</p>
      ) : (
        <div className="admin-list">
          {bans.map((b) => (
            <div key={b.ip} className="admin-row">
              <div className="admin-row-main">
                <div className="admin-topic-title mono">{b.ip}</div>
                <div className="admin-meta">
                  {b.reason && <span>{b.reason}</span>}
                  <span>{b.expires_at ? `至 ${new Date(b.expires_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}` : '永久'}</span>
                </div>
              </div>
              <div className="admin-actions">
                <button type="button" className="btn btn-small" disabled={busy} onClick={() => remove(b.ip)}>
                  <IconCheck /> 解封
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
