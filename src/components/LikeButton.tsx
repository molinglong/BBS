'use client';

import { useState } from 'react';
import Link from 'next/link';
import { IconLike } from '@/components/icons';

type Props = {
  targetType: 'topic' | 'reply';
  targetId: number;
  initialLiked: boolean;
  initialCount: number;
  canLike: boolean;
};

export default function LikeButton(props: Props) {
  const [liked, setLiked] = useState(props.initialLiked);
  const [count, setCount] = useState(props.initialCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!props.canLike) {
    return (
      <Link href="/login" className="like-btn" title="登录后可点赞" aria-label={`点赞（${props.initialCount}）`}>
        <IconLike />
        <span className="like-count">{props.initialCount}</span>
      </Link>
    );
  }

  async function onClick() {
    if (busy) return;
    setBusy(true);
    setError('');
    const prevLiked = liked;
    const prevCount = count;
    const nextLiked = !prevLiked;
    setLiked(nextLiked);
    setCount(Math.max(0, prevCount + (nextLiked ? 1 : -1)));
    try {
      const res = await fetch('/api/likes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetType: props.targetType, targetId: props.targetId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setLiked(prevLiked);
        setCount(prevCount);
        setError(data.error || '操作失败，请稍后再试');
        return;
      }
      setLiked(!!data.liked);
      setCount(Number(data.count) || 0);
    } catch {
      setLiked(prevLiked);
      setCount(prevCount);
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={`like-btn${liked ? ' is-liked' : ''}`}
      disabled={busy}
      onClick={() => void onClick()}
      title={error || (liked ? '取消点赞' : '点赞')}
      aria-label={liked ? `取消点赞（${count}）` : `点赞（${count}）`}
      aria-pressed={liked}
    >
      <IconLike />
      <span className="like-count">{count}</span>
    </button>
  );
}
