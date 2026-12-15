import type { Metadata } from 'next';
import Link from 'next/link';
import './globals.css';

export const metadata: Metadata = {
  title: 'BBS',
  description: '本地小圈子论坛',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <header className="site-header">
          <div className="container header-inner">
            <Link href="/" className="brand">
              BBS
            </Link>
            <nav className="nav">
              <Link href="/" className="nav-link">
                首页
              </Link>
              <Link href="/new" className="btn btn-primary btn-small">
                发新帖
              </Link>
            </nav>
          </div>
        </header>
        <main className="container main">{children}</main>
        <footer className="site-footer">
          <div className="container footer-inner">
            <span>本地小圈子论坛</span>
            <Link href="/admin">管理</Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
