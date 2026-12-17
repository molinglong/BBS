'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';

export default function RegisterForm() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const startedAt = useRef(0);
  const capRef = useRef<CapModalHandle | null>(null);

  useEffect(() => {
    startedAt.current = Date.now();
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    if (password !== password2) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    try {
      const capToken = await capRef.current?.ask();
      if (!capToken) return;
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          password,
          hp,
          elapsedMs: Date.now() - startedAt.current,
          capToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '注册失败，请稍后再试');
        return;
      }
      setUsername('');
      router.push('/');
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-grid auth-form" onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="reg-username">用户名</label>
        <div className="form-control-narrow">
          <input
            id="reg-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            maxLength={20}
            placeholder="1-20 个字，注册后不可修改"
            autoComplete="username"
            required
          />
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="reg-password">密码</label>
        <div className="form-control-narrow">
          <input
            id="reg-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            minLength={8}
            maxLength={128}
            placeholder="至少 8 位，不能用常见或纯数字密码"
            autoComplete="new-password"
            required
          />
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="reg-password2">确认密码</label>
        <div className="form-control-narrow">
          <input
            id="reg-password2"
            type="password"
            value={password2}
            onChange={(e) => setPassword2(e.target.value)}
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
            required
          />
        </div>
      </div>
      <div className="hp-field" aria-hidden="true">
        <label htmlFor="reg-hp">网站</label>
        <input id="reg-hp" type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" />
      </div>
      <div className="form-row">
        <div />
        <p className="hint">
          本站没有邮箱找回：忘记密码需要联系管理员重置。游客也可以发帖，注册后可随时编辑、删除自己的内容。
        </p>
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
            {busy ? '注册中…' : '注册并登录'}
          </button>
          <Link href="/login" className="btn btn-ghost">
            已有账号，去登录
          </Link>
        </div>
      </div>

      <CapModal ref={capRef} />
    </form>
  );
}
