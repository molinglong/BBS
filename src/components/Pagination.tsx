import Link from 'next/link';

export default function Pagination({
  basePath,
  page,
  totalPages,
}: {
  basePath: string;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) return null;
  const href = (p: number) => `${basePath}?page=${p}`;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    <nav className="pagination" aria-label="分页">
      {page > 1 ? <Link href={href(page - 1)}>← 上一页</Link> : <span className="disabled">← 上一页</span>}
      <span className="page-info">
        {pad(page)} / {pad(totalPages)}
      </span>
      {page < totalPages ? <Link href={href(page + 1)}>下一页 →</Link> : <span className="disabled">下一页 →</span>}
    </nav>
  );
}
