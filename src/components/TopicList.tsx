import Link from 'next/link';
import { formatTime } from '@/lib/format';

export type TopicRow = {
  id: string;
  title: string;
  author_name: string;
  reply_count: number;
  view_count: number;
  is_pinned: boolean;
  is_locked: boolean;
  last_reply_at: Date | string;
  category_name: string;
  category_slug: string;
};

export default function TopicList({ topics }: { topics: TopicRow[] }) {
  if (topics.length === 0) {
    return <div className="empty">这里还没有帖子，来发第一帖吧。</div>;
  }
  return (
    <ul className="topic-list">
      {topics.map((t) => (
        <li key={t.id} className="topic-item">
          <div className="topic-main">
            <Link href={`/t/${t.id}`} className="topic-title">
              {t.title}
            </Link>
            <div className="topic-meta">
              {t.is_pinned && <span className="badge badge-pin">置顶</span>}
              {t.is_locked && <span className="badge">锁定</span>}
              <span className="badge badge-cat">{t.category_name}</span>
              <span>{t.author_name}</span>
              <span className="dot">·</span>
              <span>{t.reply_count} 回复</span>
              <span className="dot">·</span>
              <span>{t.view_count} 浏览</span>
            </div>
          </div>
          <div className="topic-side">{formatTime(t.last_reply_at)}</div>
        </li>
      ))}
    </ul>
  );
}
