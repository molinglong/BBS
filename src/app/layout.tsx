import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import './globals.css';
import { IconGear, IconPlus } from '@/components/icons';

export const metadata: Metadata = {
  title: 'BBS',
  description: '本地小圈子论坛',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: { capable: true, title: 'BBS' },
};

export const viewport: Viewport = {
  themeColor: '#000000',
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
                <IconPlus /> 发新帖
              </Link>
            </nav>
          </div>
        </header>
        <main className="container main">{children}</main>
        <footer className="site-footer">
          <div className="container footer-inner">
            <Link href="/admin">
              <IconGear /> 管理
            </Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
