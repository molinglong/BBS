import Link from 'next/link';
import { formatTime } from '@/lib/format';
import { IconInbox, IconLock, IconPin } from '@/components/icons';
import AuthorAvatar from '@/components/AuthorAvatar';

export type TopicRow = {
  id: string;
  title: string;
  author_name: string;
  user_id: string | null;
  reply_count: number;
  view_count: number;
  is_pinned: boolean;
  is_locked: boolean;
  last_reply_at: Date | string;
  created_at: Date | string;
  category_name: string;
  category_slug: string;
};

export default function TopicList({
  topics,
  timeBasis = 'active',
  emptyText,
}: {
  topics: TopicRow[];
  timeBasis?: 'active' | 'created';
  emptyText?: string;
}) {
  if (topics.length === 0) {
    return (
      <div className="empty">
        <IconInbox /> {emptyText ?? '这里还没有帖子，来发第一帖吧。'}
      </div>
    );
  }
  const timeHeader = timeBasis === 'created' ? '发布' : '更新';
  return (
    <div className="topic-frame">
      <div className="topic-grid-row topic-list-head" aria-hidden="true">
        <div>板块</div>
        <div>主题</div>
        <div>作者</div>
        <div className="align-right">回复</div>
        <div className="align-right">{timeHeader}</div>
      </div>
      <ul className="topic-list">
        {topics.map((t) => {
          const tTime = timeBasis === 'created' ? t.created_at : t.last_reply_at;
          return (
            <li key={t.id} className="topic-grid-row topic-row">
              <div className="topic-col-cat">
                <Link href={`/c/${t.category_slug}`}>{t.category_name}</Link>
              </div>
              <div className="topic-col-main">
                <div className="topic-title-line">
                  <Link href={`/t/${t.id}`} className={`topic-title${t.is_pinned ? ' is-pinned' : ''}`}>
                    {t.title}
                  </Link>
                  {t.is_pinned && (
                    <span className="badge badge-pin">
                      <IconPin /> 置顶
                    </span>
                  )}
                  {t.is_locked && (
                    <span className="badge">
                      <IconLock /> 锁定
                    </span>
                  )}
                </div>
                <div className="topic-mobile-meta">
                  <span>{t.category_name}</span>
                  <span>·</span>
                  <span className="author-inline">
                    {t.user_id ? (
                      <Link
                        href={`/u/${encodeURIComponent(t.author_name)}`}
                        className="author-entry author-link"
                        title={`查看 ${t.author_name} 的主页`}
                      >
                        <AuthorAvatar name={t.author_name} isUser className="avatar-xs" />
                        <span>{t.author_name}</span>
                      </Link>
                    ) : (
                      <>
                        <AuthorAvatar name={t.author_name} isUser={false} className="avatar-xs" />
                        <span>{t.author_name}</span>
                      </>
                    )}
                  </span>
                  <span>·</span>
                  <span className="mono">{formatTime(tTime)}</span>
                </div>
              </div>
              <div className="topic-col-author author-inline">
                {t.user_id ? (
                  <Link
                    href={`/u/${encodeURIComponent(t.author_name)}`}
                    className="author-entry author-link"
                    title={`查看 ${t.author_name} 的主页`}
                  >
                    <AuthorAvatar name={t.author_name} isUser className="avatar-xs" />
                    <span>{t.author_name}</span>
                  </Link>
                ) : (
                  <>
                    <AuthorAvatar name={t.author_name} isUser={false} className="avatar-xs" />
                    <span>{t.author_name}</span>
                  </>
                )}
              </div>
              <div
                className={`topic-col-replies${t.reply_count === 0 ? ' is-zero' : t.reply_count >= 10 ? ' is-hot' : ''}`}
                title={`${t.reply_count} 回复`}
              >
                {t.reply_count}
              </div>
              <div className="topic-col-time">{formatTime(tTime)}</div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
