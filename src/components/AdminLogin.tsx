'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export default function AdminLogin() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '登录失败');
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
    <form className="form-grid" onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="admin-pw">管理口令</label>
        <div className="form-control-narrow">
          <input
            id="admin-pw"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>
      </div>
      {error && (
        <div className="form-row">
          <div />
          <p className="form-error">{error}</p>
        </div>
      )}
      <div className="form-row">
        <div />
        <div className="reply-form-fields">
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? '验证中…' : '进入管理后台'}
            </button>
          </div>
          <p className="hint">口令在服务器 .env.local 的 ADMIN_PASSWORD 中。</p>
        </div>
      </div>
    </form>
  );
}
