'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconLogout } from '@/components/icons';

export type SessionItem = {
  id: number;
  current: boolean;
  device: string;
  ip: string;
  lastSeen: string;
};

export default function SessionsList({ sessions }: { sessions: SessionItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasOthers = sessions.some((s) => !s.current);

  async function act(action: 'revoke' | 'revoke-others', id?: number) {
    if (busy) return;
    if (action === 'revoke-others' && !window.confirm('确定退出除当前设备外的全部登录状态吗？')) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/auth/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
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
      <div className="settings-block-head">
        <span className="hint">共 {sessions.length} 台设备保持登录</span>
        {hasOthers && (
          <button
            type="button"
            className="btn btn-small"
            disabled={busy}
            onClick={() => void act('revoke-others')}
          >
            退出其他设备
          </button>
        )}
      </div>
      <ul className="device-list">
        {sessions.map((s) => (
          <li key={s.id} className="device-row">
            <div className="device-main">
              <div className="device-name">
                {s.device}
                {s.current && <span className="badge badge-solid">当前设备</span>}
              </div>
              <div className="device-meta mono">
                最近活跃 {s.lastSeen} · IP {s.ip}
              </div>
            </div>
            {!s.current && (
              <button
                type="button"
                className="btn btn-ghost btn-small btn-danger-text"
                disabled={busy}
                onClick={() => void act('revoke', s.id)}
              >
                <IconLogout /> 退出
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
