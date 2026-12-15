import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPool } from '@/db';
import TopicList, { type TopicRow } from '@/components/TopicList';
import Pagination from '@/components/Pagination';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type Category = { id: number; slug: string; name: string };

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ page?: string }>;
}) {
  const { slug } = await params;
  const sp = await searchParams;
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);
  if (page > 10000) notFound();

  const pool = getPool();
  const catRes = await pool.query<Category>('SELECT id, slug, name FROM categories WHERE slug = $1', [slug]);
  if (catRes.rowCount === 0) notFound();
  const category = catRes.rows[0];

  const [topicsRes, countRes] = await Promise.all([
    pool.query<TopicRow>(
      `SELECT t.id, t.title, t.author_name, t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.last_reply_at,
              c.name AS category_name, c.slug AS category_slug
       FROM topics t JOIN categories c ON c.id = t.category_id
       WHERE NOT t.is_deleted AND t.category_id = $1
       ORDER BY t.is_pinned DESC, t.last_reply_at DESC
       LIMIT $2 OFFSET $3`,
      [category.id, PAGE_SIZE, (page - 1) * PAGE_SIZE]
    ),
    pool.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM topics WHERE NOT is_deleted AND category_id = $1',
      [category.id]
    ),
  ]);

  const total = countRes.rows[0].n;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  if (page > totalPages) notFound();

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link> / <span>{category.name}</span>
      </div>
      <div className="section-head">
        <h2 className="section-title">
          {category.name} <span className="section-count">{total} 帖</span>
        </h2>
        <Link href="/new" className="btn btn-primary btn-small">
          发新帖
        </Link>
      </div>
      <TopicList topics={topicsRes.rows} />
      <Pagination basePath={`/c/${category.slug}`} page={page} totalPages={totalPages} />
    </>
  );
}
