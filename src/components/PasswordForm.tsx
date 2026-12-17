'use client';

import { useState, type FormEvent } from 'react';

export default function PasswordForm() {
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setDone('');
    if (newPassword !== confirm) {
      setError('两次输入的新密码不一致');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/auth/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ oldPassword, newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '修改失败，请稍后再试');
        return;
      }
      setOldPassword('');
      setNewPassword('');
      setConfirm('');
      setDone('密码已修改，其他设备已退出登录。');
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-grid settings-form" onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="set-old-pw">当前密码</label>
        <div className="form-control-narrow">
          <input
            id="set-old-pw"
            type="password"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            maxLength={128}
            autoComplete="current-password"
            required
          />
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="set-new-pw">新密码</label>
        <div className="form-control-narrow">
          <input
            id="set-new-pw"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            minLength={8}
            maxLength={128}
            placeholder="至少 8 位，不能用常见或纯数字密码"
            autoComplete="new-password"
            required
          />
        </div>
      </div>
      <div className="form-row">
        <label htmlFor="set-new-pw2">确认新密码</label>
        <div className="form-control-narrow">
          <input
            id="set-new-pw2"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            minLength={8}
            maxLength={128}
            autoComplete="new-password"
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
      {done && (
        <div className="form-row">
          <div />
          <p className="notice">{done}</p>
        </div>
      )}
      <div className="form-row">
        <div />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary btn-small" disabled={busy}>
            {busy ? '保存中…' : '保存新密码'}
          </button>
          <span className="hint">修改后其他设备会被退出，当前设备保持登录</span>
        </div>
      </div>
    </form>
  );
}
