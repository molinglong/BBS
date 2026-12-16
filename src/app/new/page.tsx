import Link from 'next/link';
import { cookies } from 'next/headers';
import { getPool } from '@/db';
import { isReadOnly } from '@/lib/settings';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import NewTopicForm from '@/components/NewTopicForm';

export const dynamic = 'force-dynamic';

type Category = { id: number; name: string };

export default async function NewTopicPage() {
  const res = await getPool().query<Category>('SELECT id, name FROM categories ORDER BY sort_order, id');
  const readOnly = await isReadOnly();
  const cookieStore = await cookies();
  const user = await getSessionUser(cookieStore.get(USER_COOKIE)?.value);
  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>发新帖</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">发新帖</h1>
      </div>
      {readOnly ? (
        <div className="notice notice-warn">站点维护中，暂时关闭发帖。</div>
      ) : (
        <NewTopicForm categories={res.rows} currentUsername={user?.username ?? null} />
      )}
    </>
  );
}
