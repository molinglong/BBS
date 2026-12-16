import Link from 'next/link';
import { IconChevronLeft, IconChevronRight } from '@/components/icons';

function pageItems(page: number, total: number): (number | 'gap')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const items: (number | 'gap')[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(total - 1, page + 1);
  if (start > 2) items.push('gap');
  for (let i = start; i <= end; i++) items.push(i);
  if (end < total - 1) items.push('gap');
  items.push(total);
  return items;
}

export default function Pagination({
  basePath,
  page,
  totalPages,
  params,
}: {
  basePath: string;
  page: number;
  totalPages: number;
  params?: Record<string, string | undefined>;
}) {
  if (totalPages <= 1) return null;
  const base: Record<string, string> = {};
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v && k !== 'page') base[k] = v;
    }
  }
  const href = (p: number) => {
    const q = new URLSearchParams(base);
    if (p > 1) q.set('page', String(p));
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <nav className="pagination" aria-label="分页">
      {page > 1 ? (
        <Link href={href(page - 1)}>
          <IconChevronLeft /> 上一页
        </Link>
      ) : (
        <span className="disabled">
          <IconChevronLeft /> 上一页
        </span>
      )}
      <span className="page-nums">
        {pageItems(page, totalPages).map((it, i) =>
          it === 'gap' ? (
            <span key={`gap-${i}`} className="page-gap" aria-hidden="true">
              …
            </span>
          ) : (
            <Link
              key={it}
              href={href(it)}
              className={`page-num${it === page ? ' is-current' : ''}`}
              aria-current={it === page ? 'page' : undefined}
            >
              {it}
            </Link>
          )
        )}
      </span>
      <span className="page-info">
        {pad(page)} / {pad(totalPages)}
      </span>
      {page < totalPages ? (
        <Link href={href(page + 1)}>
          下一页 <IconChevronRight />
        </Link>
      ) : (
        <span className="disabled">
          下一页 <IconChevronRight />
        </span>
      )}
    </nav>
  );
}
