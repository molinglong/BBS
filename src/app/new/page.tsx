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
        <Link href="/">首页</Link>
        <span>/</span>
        <span>发新帖</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">发新帖</h1>
      </div>
      <NewTopicForm categories={res.rows} />
    </>
  );
}
