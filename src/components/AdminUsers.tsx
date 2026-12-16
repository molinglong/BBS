'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export type AdminUserItem = {
  id: number;
  username: string;
  createdAt: string;
  banned: boolean;
  topicCount: number;
  replyCount: number;
};

export default function AdminUsers({ users }: { users: AdminUserItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');

  async function send(userId: number, payload: Record<string, unknown>): Promise<boolean> {
    if (busy !== null) return false;
    setError('');
    setBusy(userId);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, ...payload }),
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
      setBusy(null);
    }
  }

  async function onToggleBan(u: AdminUserItem) {
    if (u.banned) {
      if (await send(u.id, { action: 'unban' })) router.refresh();
      return;
    }
    if (!window.confirm(`确定禁用用户「${u.username}」吗？其所有登录状态会被强制退出。`)) return;
    if (await send(u.id, { action: 'ban' })) router.refresh();
  }

  async function onResetPassword(u: AdminUserItem) {
    const password = window.prompt(`为「${u.username}」设置新密码（至少 8 位）：`);
    if (!password) return;
    if (await send(u.id, { action: 'reset', password })) {
      window.alert('密码已重置，该用户的所有登录状态已失效。');
      router.refresh();
    }
  }

  if (users.length === 0) return <div className="empty">还没有注册用户。</div>;

  return (
    <div>
      <div className="admin-list">
        {users.map((u) => (
          <div key={u.id} className={`admin-row${u.banned ? ' is-deleted' : ''}`}>
            <div className="admin-row-main">
              <strong>{u.username}</strong>
              <div className="admin-meta">
                {u.banned && <span className="badge badge-danger">已禁用</span>}
                <span className="mono">{new Date(u.createdAt).toLocaleString('zh-CN')} 注册</span>
                <span>·</span>
                <span className="mono">{u.topicCount} 帖</span>
                <span>·</span>
                <span className="mono">{u.replyCount} 回复</span>
              </div>
            </div>
            <div className="admin-actions">
              <button
                type="button"
                className={`btn btn-small ${u.banned ? 'btn-ghost' : 'btn-danger-text'}`}
                disabled={busy !== null}
                onClick={() => void onToggleBan(u)}
              >
                {busy === u.id ? '处理中…' : u.banned ? '启用' : '禁用'}
              </button>
              <button
                type="button"
                className="btn btn-small btn-ghost"
                disabled={busy !== null}
                onClick={() => void onResetPassword(u)}
              >
                重置密码
              </button>
            </div>
          </div>
        ))}
      </div>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
