'use client';

import { useState } from 'react';
import Link from 'next/link';

export default function SortTabs({
  basePath,
  active,
  items,
  param = 'sort',
  defaultKey = 'active',
  params,
}: {
  basePath: string;
  active: string;
  items: readonly { key: string; label: string }[];
  param?: string;
  defaultKey?: string;
  params?: Record<string, string | undefined>;
}) {
  const [open, setOpen] = useState(false);
  const current = items.find((it) => it.key === active) ?? items[0];

  function hrefFor(key: string): string {
    const q = new URLSearchParams();
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v) q.set(k, v);
      }
    }
    if (key !== defaultKey) q.set(param, key);
    const s = q.toString();
    return s ? `${basePath}?${s}` : basePath;
  }

  return (
    <nav className="sort-tabs" aria-label="排序方式">
      <button
        type="button"
        className={`sort-toggle${open ? ' is-open' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sort-label">排序</span>
        <span className="sort-current">{current?.label}</span>
        <span className="sort-caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>

      {open && (
        <div className="sort-options">
          {items.map((it) => (
            <Link
              key={it.key}
              href={hrefFor(it.key)}
              className={`sort-link${active === it.key ? ' is-active' : ''}`}
              onClick={() => setOpen(false)}
            >
              {it.label}
            </Link>
          ))}
        </div>
      )}
    </nav>
  );
}
