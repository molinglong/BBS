import Link from 'next/link';

export default function SortTabs({
  basePath,
  active,
  items,
  param = 'sort',
  defaultKey = 'active',
}: {
  basePath: string;
  active: string;
  items: readonly { key: string; label: string }[];
  param?: string;
  defaultKey?: string;
}) {
  return (
    <nav className="sort-tabs" aria-label="排序方式">
      <span className="sort-label">排序</span>
      {items.map((it) => {
        const href = it.key === defaultKey ? basePath : `${basePath}?${param}=${it.key}`;
        return (
          <Link key={it.key} href={href} className={`sort-link${active === it.key ? ' is-active' : ''}`}>
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
