import { IconSearch } from '@/components/icons';

export default function SearchBox({ defaultValue = '', big = false }: { defaultValue?: string; big?: boolean }) {
  return (
    <form className={`search-box${big ? ' search-box-lg' : ''}`} action="/search" method="get" role="search">
      <IconSearch className="search-icon" />
      <input
        type="search"
        name="q"
        defaultValue={defaultValue}
        placeholder="搜索帖子、作者、回复…"
        maxLength={50}
        aria-label="搜索关键词"
        autoComplete="off"
      />
      <button type="submit" className="search-btn">
        搜索
      </button>
    </form>
  );
}
