'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IconStar } from '@/components/icons';

export default function BookmarkButton({
  topicId,
  initialBookmarked,
  loggedIn,
  mode = 'toggle',
  small = false,
}: {
  topicId: number;
  initialBookmarked: boolean;
  loggedIn: boolean;
  mode?: 'toggle' | 'remove';
  small?: boolean;
}) {
  const router = useRouter();
  const [bookmarked, setBookmarked] = useState(initialBookmarked);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!loggedIn && mode === 'toggle') {
    return (
      <Link href="/login" className={`btn btn-ghost${small ? ' btn-small' : ''}`} title="登录后可收藏帖子">
        <IconStar /> 收藏
      </Link>
    );
  }

  async function act(next: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/topics/${topicId}/bookmark`, {
        method: next ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return;
      }
      setBookmarked(next);
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  if (mode === 'remove') {
    return (
      <span className="bookmark-btn-wrap">
        <button
          type="button"
          className={`btn btn-ghost btn-danger-text${small ? ' btn-small' : ''}`}
          disabled={busy}
          onClick={() => void act(false)}
        >
          {busy ? '处理中…' : '取消收藏'}
        </button>
        {error && <span className="follow-error">{error}</span>}
      </span>
    );
  }

  return (
    <span className="bookmark-btn-wrap">
      <button
        type="button"
        className={`btn btn-ghost${bookmarked ? ' is-bookmarked' : ''}${small ? ' btn-small' : ''}`}
        disabled={busy}
        aria-pressed={bookmarked}
        title={bookmarked ? '取消收藏' : '收藏帖子'}
        onClick={() => void act(!bookmarked)}
      >
        <IconStar /> {bookmarked ? '已收藏' : '收藏'}
      </button>
      {error && <span className="follow-error">{error}</span>}
    </span>
  );
}
