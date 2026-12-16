import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { getPool } from '@/db';
import { dbRateLimit } from '@/lib/dbLimit';
import { formatTime } from '@/lib/format';
import Pagination from '@/components/Pagination';
import SearchBox from '@/components/SearchBox';
import { IconSearch } from '@/components/icons';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 20;

type SearchRow = {
  id: string;
  title: string;
  body: string;
  author_name: string;
  reply_count: number;
  view_count: number;
  is_pinned: boolean;
  is_locked: boolean;
  last_reply_at: Date;
  category_name: string;
  category_slug: string;
  title_hit: boolean;
  body_hit: boolean;
  author_hit: boolean;
};

type ReplyHit = { topic_id: string; author_name: string; body: string; created_at: Date };

function collapse(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function highlight(text: string, keyword: string): ReactNode {
  if (!keyword) return text;
  const esc = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${esc})`, 'gi'));
  const lower = keyword.toLowerCase();
  return parts.map((part, i) => (part.toLowerCase() === lower ? <mark key={i}>{part}</mark> : part));
}

function snippet(text: string, keyword: string, radius = 42): string {
  const t = collapse(text);
  const idx = t.toLowerCase().indexOf(keyword.toLowerCase());
  if (idx < 0) return t.slice(0, radius * 2) + (t.length > radius * 2 ? '…' : '');
  const start = Math.max(0, idx - radius);
  const end = Math.min(t.length, idx + keyword.length + radius);
  return `${start > 0 ? '…' : ''}${t.slice(start, end)}${end < t.length ? '…' : ''}`;
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const sp = await searchParams;
  const q = collapse(typeof sp.q === 'string' ? sp.q : '').slice(0, 50);
  const page = Math.max(1, parseInt(sp.page ?? '1', 10) || 1);

  const headerList = await headers();
  const ip =
    (headerList.get('x-forwarded-for') ?? '').split(',')[0].trim() || headerList.get('x-real-ip') || 'local';

  let limited = false;
  let retryAfter = 0;
  if (q) {
    const rl = await dbRateLimit(`search:${ip}`, 30, 60_000);
    if (!rl.ok) {
      limited = true;
      retryAfter = rl.retryAfterSec;
    }
  }

  let rows: SearchRow[] = [];
  let total = 0;
  let totalPages = 1;
  let replyHits = new Map<string, ReplyHit>();

  if (q && !limited) {
    const pool = getPool();
    const pattern = '%' + q.replace(/[!%_]/g, (m) => '!' + m) + '%';
    const where = `NOT t.is_deleted AND NOT t.is_pending AND (
        t.title ILIKE $1 ESCAPE '!' OR t.body ILIKE $1 ESCAPE '!' OR t.author_name ILIKE $1 ESCAPE '!'
        OR EXISTS (SELECT 1 FROM replies r WHERE r.topic_id = t.id AND NOT r.is_deleted AND NOT r.is_pending AND r.body ILIKE $1 ESCAPE '!')
      )`;
    const [listRes, countRes] = await Promise.all([
      pool.query<SearchRow>(
        `SELECT t.id, t.title, t.body, t.author_name, t.reply_count, t.view_count, t.is_pinned, t.is_locked, t.last_reply_at,
                c.name AS category_name, c.slug AS category_slug,
                (t.title ILIKE $1 ESCAPE '!') AS title_hit,
                (t.body ILIKE $1 ESCAPE '!') AS body_hit,
                (t.author_name ILIKE $1 ESCAPE '!') AS author_hit
         FROM topics t JOIN categories c ON c.id = t.category_id
         WHERE ${where}
         ORDER BY (t.title ILIKE $1 ESCAPE '!') DESC, t.last_reply_at DESC
         LIMIT $2 OFFSET $3`,
        [pattern, PAGE_SIZE, (page - 1) * PAGE_SIZE]
      ),
      pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM topics t WHERE ${where}`, [pattern]),
    ]);
    rows = listRes.rows;
    total = countRes.rows[0].n;
    totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (page > totalPages && page > 1) notFound();

    if (rows.length > 0) {
      const ids = rows.map((r) => r.id);
      const rh = await pool.query<ReplyHit>(
        `SELECT DISTINCT ON (r.topic_id) r.topic_id, r.author_name, r.body, r.created_at
         FROM replies r
         WHERE r.topic_id = ANY($1::bigint[]) AND NOT r.is_deleted AND NOT r.is_pending AND r.body ILIKE $2 ESCAPE '!'
         ORDER BY r.topic_id, r.created_at DESC`,
        [ids, pattern]
      );
      replyHits = new Map(rh.rows.map((r) => [String(r.topic_id), r]));
    }
  }

  return (
    <div className="search-page">
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>搜索</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">搜索</h1>
      </div>

      <SearchBox defaultValue={q} big />

      {limited ? (
        <div className="notice notice-warn">搜索太频繁，请 {retryAfter} 秒后再试。</div>
      ) : !q ? (
        <div className="empty">
          <IconSearch /> 输入关键词搜索帖子标题、正文、作者和回复内容。
        </div>
      ) : (
        <>
          <div className="search-summary mono">
            找到 <strong>{total}</strong> 个帖子
            {total > 0 ? `（第 ${page} / ${totalPages} 页）` : ''}
          </div>
          {rows.length === 0 ? (
            <div className="empty">
              <IconSearch /> 没有找到包含“{q}”的内容，换个关键词试试。
            </div>
          ) : (
            <div className="search-results">
              {rows.map((r) => {
                const rh = replyHits.get(String(r.id));
                const textHit = r.title_hit || r.body_hit;
                return (
                  <article key={r.id} className="search-result">
                    <div className="search-result-title">
                      <Link href={`/t/${r.id}`}>{highlight(r.title, q)}</Link>
                      {r.is_pinned && <span className="badge badge-pin">置顶</span>}
                      {r.is_locked && <span className="badge">锁定</span>}
                    </div>
                    {textHit && r.body && (
                      <p className="search-snippet">{highlight(snippet(r.body, q), q)}</p>
                    )}
                    {!textHit && rh && (
                      <p className="search-snippet search-snippet-reply">
                        <span className="search-reply-tag">回复中命中</span>
                        <span className="search-reply-author">{rh.author_name}：</span>
                        {highlight(snippet(rh.body, q), q)}
                      </p>
                    )}
                    <div className="search-meta mono">
                      <Link href={`/c/${r.category_slug}`}>{r.category_name}</Link>
                      <span>·</span>
                      <span>{r.author_hit ? <>{highlight(r.author_name, q)}（作者）</> : r.author_name}</span>
                      <span>·</span>
                      <span>{formatTime(r.last_reply_at)}</span>
                      <span>·</span>
                      <span>{r.reply_count} 回复</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          <Pagination basePath="/search" page={page} totalPages={totalPages} params={{ q }} />
        </>
      )}
    </div>
  );
}
