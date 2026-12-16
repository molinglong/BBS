'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { IconLogout } from '@/components/icons';

export default function LogoutButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function onClick() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/admin/logout', { method: 'POST' });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <button type="button" className="btn btn-small" disabled={busy} onClick={onClick}>
      <IconLogout /> 退出管理
    </button>
  );
}
