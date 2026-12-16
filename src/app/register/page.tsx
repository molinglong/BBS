import Link from 'next/link';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { USER_COOKIE, getSessionUser } from '@/lib/userAuth';
import RegisterForm from '@/components/RegisterForm';

export const dynamic = 'force-dynamic';

export default async function RegisterPage() {
  const cookieStore = await cookies();
  if (await getSessionUser(cookieStore.get(USER_COOKIE)?.value)) redirect('/account');

  return (
    <>
      <div className="crumb">
        <Link href="/">首页</Link>
        <span>/</span>
        <span>注册</span>
      </div>
      <div className="page-head">
        <h1 className="page-title">注册</h1>
      </div>
      <RegisterForm />
    </>
  );
}
