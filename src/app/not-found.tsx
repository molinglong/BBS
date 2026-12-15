import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="empty empty-page">
      <h1>404</h1>
      <p>页面不存在，或内容已被删除。</p>
      <Link href="/" className="btn btn-primary">
        返回首页
      </Link>
    </div>
  );
}
