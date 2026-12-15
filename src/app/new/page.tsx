import Link from 'next/link';
import { getPool } from '@/db';
import NewTopicForm from '@/components/NewTopicForm';

export const dynamic = 'force-dynamic';

type Category = { id: number; name: string };

export default async function NewTopicPage() {
  const res = await getPool().query<Category>('SELECT id, name FROM categories ORDER BY sort_order, id');
  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link> / <span>发新帖</span>
      </div>
      <h1 className="page-title">发新帖</h1>
      <NewTopicForm categories={res.rows} />
    </>
  );
}
