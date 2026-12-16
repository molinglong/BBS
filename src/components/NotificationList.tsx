'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export type NotificationItem = {
  id: number;
  kind: 'reply' | 'follow' | 'like';
  likeTarget?: 'topic' | 'reply';
  unread: boolean;
  actorName: string;
  excerpt: string;
  topicTitle: string;
  href: string | null;
  createdAtText: string;
};

export default function NotificationList({ items }: { items: NotificationItem[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasUnread = items.some((i) => i.unread);

  async function markRead(payload: { id?: number; all?: boolean }): Promise<boolean> {
    try {
      const res = await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return false;
      }
      return true;
    } catch {
      setError('网络错误，请重试');
      return false;
    }
  }

  async function onClickItem(item: NotificationItem) {
    if (busy) return;
    if (item.unread) {
      setBusy(true);
      await markRead({ id: item.id });
      setBusy(false);
    }
    if (item.href) {
      router.push(item.href);
    } else {
      router.refresh();
    }
  }

  async function onMarkAll() {
    if (busy) return;
    setBusy(true);
    setError('');
    if (await markRead({ all: true })) router.refresh();
    setBusy(false);
  }

  return (
    <div>
      {hasUnread && (
        <div className="notify-toolbar">
          <span className="hint">有未读通知</span>
          <button type="button" className="btn btn-small" disabled={busy} onClick={() => void onMarkAll()}>
            全部标为已读
          </button>
        </div>
      )}
      <ul className="notify-list">
        {items.map((n) => (
          <li key={n.id} className={`notify-item${n.unread ? '' : ' is-read'}`}>
            <span className="notify-dot" aria-hidden="true" />
            <div className="notify-main">
              <div className="notify-line">
                {n.kind === 'follow' ? (
                  <>
                    <strong>{n.actorName}</strong> 关注了你
                  </>
                ) : n.kind === 'like' ? (
                  <>
                    <strong>{n.actorName}</strong> 赞了你的{n.likeTarget === 'topic' ? '帖子' : '回复'}
                    {n.topicTitle ? (
                      <>
                        {' '}
                        <span>《{n.topicTitle}》</span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <strong>{n.actorName}</strong> 回复了你的{n.topicTitle ? (
                      <>
                        {' '}
                        <span>
                          《{n.topicTitle}》
                        </span>
                      </>
                    ) : null}
                  </>
                )}
              </div>
              {n.excerpt && <p className="notify-excerpt">{n.excerpt}</p>}
              <div className="notify-meta mono">
                <span>{n.createdAtText}</span>
                {n.unread && <span>· 未读</span>}
                {!n.href && <span>· 内容已删除或不可见</span>}
              </div>
            </div>
            <div className="notify-actions">
              {n.href && (
                <button
                  type="button"
                  className="btn btn-ghost btn-small"
                  disabled={busy}
                  onClick={() => void onClickItem(n)}
                >
                  查看
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
