'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';

export default function AdminLogin() {
  const router = useRouter();
  const capRef = useRef<CapModalHandle | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(capToken?: string) {
    const body: Record<string, string> = { password };
    if (code.trim()) body.code = code.trim();
    if (capToken) body.capToken = capToken;
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (needTotp && !/^\d{6}$/.test(code.trim())) {
      setError('请输入 6 位动态验证码');
      return;
    }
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
        if (data?.needTotp) setNeedTotp(true);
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
    <>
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
        {needTotp && (
          <div className="form-row">
            <label htmlFor="admin-totp">动态验证码</label>
            <div className="form-control-narrow">
              <input
                id="admin-totp"
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6 位数字"
                autoFocus
                required
              />
            </div>
          </div>
        )}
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
                {busy ? '验证中…' : needTotp ? '验证并登录' : '进入管理后台'}
              </button>
            </div>
            <p className="hint">
              {needTotp
                ? '打开验证器 App 查看 6 位动态验证码。'
                : '口令在服务器 .env.local 的 ADMIN_PASSWORD 中。'}
            </p>
          </div>
        </div>
      </form>
      <CapModal ref={capRef} />
    </>
  );
}
