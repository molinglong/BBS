'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function FollowButton({
  username,
  initialFollowing,
  initialFollowsYou,
}: {
  username: string;
  initialFollowing: boolean;
  initialFollowsYou: boolean;
}) {
  const router = useRouter();
  const [following, setFollowing] = useState(initialFollowing);
  const [followsYou, setFollowsYou] = useState(initialFollowsYou);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function onClick() {
    if (busy) return;
    if (following && !window.confirm(`确定取消关注 ${username} 吗？`)) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, {
        method: following ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return;
      }
      setFollowing(!!data.following);
      setFollowsYou(!!data.followsYou);
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  const label = following ? (followsYou ? '互相关注' : '已关注') : followsYou ? '回关' : '关注';

  return (
    <span className="follow-btn-wrap">
      <button
        type="button"
        className={`btn btn-small${following ? '' : ' btn-primary'}`}
        disabled={busy}
        onClick={() => void onClick()}
        title={following ? '点击取消关注' : undefined}
      >
        {busy ? '处理中…' : label}
      </button>
      {!following && followsYou && <span className="hint">TA 关注了你</span>}
      {error && <span className="follow-error">{error}</span>}
    </span>
  );
}
