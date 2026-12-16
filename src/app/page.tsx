import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPool } from '@/db';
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
  searchParams: Promise<{ page?: string; sort?: string }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();
  const sort = parseTopicSort(sp.sort);

  const pool = getPool();
  const [catsRes, topicsRes, countRes] = await Promise.all([
    pool.query<Category>(
      `SELECT c.id, c.slug, c.name,
              (SELECT count(*)::int FROM topics t WHERE t.category_id = c.id AND NOT t.is_deleted AND NOT t.is_pending) AS topic_count
       FROM categories c
       ORDER BY c.sort_order, c.id`
    ),
    pool.query<TopicRow>(
      `SELECT t.id, t.title, t.author_name, t.user_id, t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.last_reply_at, t.created_at,
              c.name AS category_name, c.slug AS category_slug
       FROM topics t JOIN categories c ON c.id = t.category_id
       WHERE NOT t.is_deleted AND NOT t.is_pending
       ORDER BY ${topicOrderBy(sort)}
       LIMIT $1 OFFSET $2`,
      [PAGE_SIZE, (page - 1) * PAGE_SIZE]
    ),
    pool.query<{ n: number }>('SELECT count(*)::int AS n FROM topics WHERE NOT is_deleted AND NOT is_pending'),
  ]);

  const total = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();

  return (
    <>
      <nav className="board-tabs" aria-label="板块">
        <Link href="/" className="board-tab is-active">
          <span>全部</span>
          <span className="board-tab-count">{total}</span>
        </Link>
        {catsRes.rows.map((c) => (
          <Link key={c.id} href={`/c/${c.slug}`} className="board-tab">
            <span>{c.name}</span>
            <span className="board-tab-count">{c.topic_count}</span>
          </Link>
        ))}
      </nav>

      <div className="list-toolbar">
        <SortTabs basePath="/" active={sort} items={TOPIC_SORTS} />
        <SearchBox />
      </div>

      <section>
        <TopicList topics={topicsRes.rows} timeBasis={sort === 'new' ? 'created' : 'active'} />
        <Pagination
          basePath="/"
          page={page}
          totalPages={totalPages}
          params={{ sort: sort === 'active' ? undefined : sort }}
        />
      </section>
    </>
  );
}
