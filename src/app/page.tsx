import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import TopicList, { type TopicRow } from '@/components/TopicList';
import Pagination from '@/components/Pagination';
import SortTabs from '@/components/SortTabs';
import SearchBox from '@/components/SearchBox';
import { TOPIC_SORTS, parseTopicSort, topicOrderBy } from '@/lib/sort';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type Category = { id: number; slug: string; name: string; topic_count: number };

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; sort?: string; feed?: string }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();
  const feed = sp.feed === 'following';
  const sortParam = parseTopicSort(sp.sort);
  const feedSort = sp.sort ? sortParam : 'new';
  const effectiveSort = feed ? feedSort : sortParam;

  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);

  const pool = getPool();
  const [catsRes, allCountRes, followCountRes] = await Promise.all([
    pool.query<Category>(
      `SELECT c.id, c.slug, c.name,
              (SELECT count(*)::int FROM topics t WHERE t.category_id = c.id AND NOT t.is_deleted AND NOT t.is_pending) AS topic_count
       FROM categories c
       ORDER BY c.sort_order, c.id`
    ),
    pool.query<{ n: number }>('SELECT count(*)::int AS n FROM topics WHERE NOT is_deleted AND NOT is_pending'),
    user
      ? pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM topics t
           WHERE NOT t.is_deleted AND NOT t.is_pending
             AND t.user_id IN (SELECT f.followee_id FROM follows f WHERE f.follower_id = $1)`,
          [user.id]
        )
      : Promise.resolve(null),
  ]);
  const allTotal = allCountRes.rows[0].n;
  const followTotal = followCountRes?.rows[0].n ?? 0;

  let topics: TopicRow[] = [];
  let total = 0;
  let totalPages = 1;

  if (feed && user) {
    const [topicsRes] = await Promise.all([
      pool.query<TopicRow>(
        `SELECT t.id, t.title, t.author_name, t.user_id, t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.last_reply_at, t.created_at,
                c.name AS category_name, c.slug AS category_slug
         FROM topics t JOIN categories c ON c.id = t.category_id
         WHERE NOT t.is_deleted AND NOT t.is_pending
           AND t.user_id IN (SELECT f.followee_id FROM follows f WHERE f.follower_id = $1)
         ORDER BY ${topicOrderBy(effectiveSort)}
         LIMIT $2 OFFSET $3`,
        [user.id, PAGE_SIZE, (page - 1) * PAGE_SIZE]
      ),
    ]);
    topics = topicsRes.rows;
    total = followTotal;
    totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > totalPages) notFound();
  } else if (!feed) {
    const [topicsRes, countRes] = await Promise.all([
      pool.query<TopicRow>(
        `SELECT t.id, t.title, t.author_name, t.user_id, t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.last_reply_at, t.created_at,
                c.name AS category_name, c.slug AS category_slug
         FROM topics t JOIN categories c ON c.id = t.category_id
         WHERE NOT t.is_deleted AND NOT t.is_pending
         ORDER BY ${topicOrderBy(effectiveSort)}
         LIMIT $1 OFFSET $2`,
        [PAGE_SIZE, (page - 1) * PAGE_SIZE]
      ),
      pool.query<{ n: number }>('SELECT count(*)::int AS n FROM topics WHERE NOT is_deleted AND NOT is_pending'),
    ]);
    topics = topicsRes.rows;
    total = countRes.rows[0].n;
    totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > totalPages) notFound();
  }

  return (
    <>
      <nav className="board-tabs" aria-label="板块">
        <Link href="/" className={`board-tab${!feed ? ' is-active' : ''}`}>
          <span>全部</span>
          <span className="board-tab-count">{allTotal}</span>
        </Link>
        {catsRes.rows.map((c) => (
          <Link key={c.id} href={`/c/${c.slug}`} className="board-tab">
            <span>{c.name}</span>
            <span className="board-tab-count">{c.topic_count}</span>
          </Link>
        ))}
        {user && (
          <Link href="/?feed=following" className={`board-tab${feed ? ' is-active' : ''}`}>
            <span>关注</span>
            <span className="board-tab-count">{followTotal}</span>
          </Link>
        )}
      </nav>

      <div className="list-toolbar">
        <SortTabs
          basePath="/"
          active={effectiveSort}
          items={TOPIC_SORTS}
          defaultKey={feed ? 'new' : 'active'}
          params={feed ? { feed: 'following' } : undefined}
        />
        <SearchBox />
      </div>

      {feed && !user ? (
        <div className="notice">
          登录后才能查看关注的人发的帖子。
          <Link href="/login" style={{ textDecoration: 'underline', marginLeft: 6 }}>
            去登录
          </Link>
        </div>
      ) : (
        <section>
          <TopicList
            topics={topics}
            timeBasis={effectiveSort === 'new' ? 'created' : 'active'}
            emptyText={feed ? '你关注的人还没有发帖。' : undefined}
          />
          <Pagination
            basePath="/"
            page={page}
            totalPages={totalPages}
            params={
              feed
                ? { feed: 'following', sort: feedSort === 'new' ? undefined : feedSort }
                : { sort: effectiveSort === 'active' ? undefined : effectiveSort }
            }
          />
        </section>
      )}
    </>
  );
}
