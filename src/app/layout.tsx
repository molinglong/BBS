import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: '论坛',
  description: '本地小圈子论坛',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="site-header">
          <div className="container header-inner">
            <Link href="/" className="brand">
              论坛
            </Link>
            <nav className="nav">
              <Link href="/">首页</Link>
              <Link href="/new" className="btn btn-primary btn-small">
                发新帖
              </Link>
            </nav>
          </div>
        </header>
        <main className="container main">{children}</main>
        <footer className="site-footer">
          <div className="container">
            本地小圈子论坛 · <Link href="/admin">管理</Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
