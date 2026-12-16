'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LogoutUserButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/');
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn btn-ghost btn-small" disabled={busy} onClick={() => void onClick()}>
      {busy ? '退出中…' : '退出登录'}
    </button>
  );
}
