import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import { cookies } from 'next/headers';
import './globals.css';
import { IconGear, IconHome, IconLogin, IconPlus, IconUserPlus } from '@/components/icons';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import AuthorAvatar from '@/components/AuthorAvatar';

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

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);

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
                <IconHome /> 首页
              </Link>
              {user ? (
                <Link href="/account" className="nav-auth" title={`${user.username}（已登录）`}>
                  <AuthorAvatar name={user.username} isUser className="avatar-sm" />
                  <span className="nav-auth-name">{user.username}</span>
                </Link>
              ) : (
                <>
                  <Link href="/login" className="nav-link">
                    <IconLogin /> 登录
                  </Link>
                  <Link href="/register" className="nav-link">
                    <IconUserPlus /> 注册
                  </Link>
                </>
              )}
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
