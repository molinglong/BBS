'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';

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
  const capRef = useRef<CapModalHandle | null>(null);
  const [following, setFollowing] = useState(initialFollowing);
  const [followsYou, setFollowsYou] = useState(initialFollowsYou);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function send(method: 'POST' | 'DELETE', capToken?: string) {
    const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(capToken ? { capToken } : {}),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function onClick() {
    if (busy) return;
    if (following && !window.confirm(`确定取消关注 ${username} 吗？`)) return;
    setBusy(true);
    setError('');
    try {
      const method = following ? 'DELETE' : 'POST';
      let { res, data } = await send(method);
      if (!res.ok && data?.needCap) {
        const capToken = await capRef.current?.ask();
        if (!capToken) {
          setError('已取消人机验证');
          return;
        }
        ({ res, data } = await send(method, capToken));
      }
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
    <>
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
      <CapModal ref={capRef} />
    </>
  );
}
