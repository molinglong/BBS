'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

const OPTIONS = [
  { value: 'public', label: '所有人可见（包括游客）' },
  { value: 'users', label: '仅登录用户可见' },
  { value: 'private', label: '仅自己可见' },
];

const DM_OPTIONS = [
  { value: 'all', label: '所有人' },
  { value: 'friends', label: '仅好友' },
  { value: 'following', label: '我关注的人' },
  { value: 'none', label: '无人' },
];

export default function PrivacyForm({
  initialVisibility,
  initialDmVisibility = 'all',
}: {
  initialVisibility: string;
  initialDmVisibility?: string;
}) {
  const router = useRouter();
  const [value, setValue] = useState(initialVisibility);
  const [dmValue, setDmValue] = useState(initialDmVisibility);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError('');
    setDone('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/privacy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ followListVisibility: value, dmVisibility: dmValue }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '保存失败，请稍后再试');
        return;
      }
      setDone('已保存。');
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form-grid privacy-form" onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="privacy-follow">关注与粉丝列表</label>
        <div className="form-control-narrow">
          <select
            id="privacy-follow"
            className="privacy-select"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          >
            {OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div />
        <p className="hint">控制谁能看到你主页上的关注数、粉丝数，以及关注/粉丝名单。</p>
      </div>
      <div className="form-row">
        <label htmlFor="privacy-dm">谁可以给我发私信</label>
        <div className="form-control-narrow">
          <select
            id="privacy-dm"
            className="privacy-select"
            value={dmValue}
            onChange={(e) => setDmValue(e.target.value)}
          >
            {DM_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div />
        <p className="hint">设为「仅好友」后只有互相关注的好友能给你发私信；「我关注的人」指你关注的人可以发。无论哪种设置，非好友都只能先发 1 条打招呼，你回复后才会解锁继续聊。</p>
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
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </form>
  );
}
