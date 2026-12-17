'use client';

import { useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';

export default function LoginForm() {
  const router = useRouter();
  const capRef = useRef<CapModalHandle | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(capToken?: string) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(capToken ? { username, password, capToken } : { username, password }),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      let { res, data } = await send();
      if (!res.ok && data?.needCap) {
        const capToken = await capRef.current?.ask();
        if (!capToken) {
          setError('已取消人机验证');
          return;
        }
        ({ res, data } = await send(capToken));
      }
      if (!res.ok || !data.ok) {
        setError(data.error || '登录失败，请稍后再试');
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form className="form-grid auth-form" onSubmit={onSubmit}>
        <div className="form-row">
          <label htmlFor="login-username">用户名</label>
          <div className="form-control-narrow">
            <input
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={20}
              autoComplete="username"
              required
            />
          </div>
        </div>
        <div className="form-row">
          <label htmlFor="login-password">密码</label>
          <div className="form-control-narrow">
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              maxLength={128}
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
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? '登录中…' : '登录'}
            </button>
            <Link href="/register" className="btn btn-ghost">
              注册账号
            </Link>
          </div>
        </div>
      </form>
      <CapModal ref={capRef} />
    </>
  );
}
