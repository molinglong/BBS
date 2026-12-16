'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

const TOPIC_PREFIX = 'luntan:edit:topic:';
const REPLY_PREFIX = 'luntan:edit:reply:';

function collectKeys(): string[] {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith(TOPIC_PREFIX) || k.startsWith(REPLY_PREFIX))) keys.push(k);
  }
  return keys;
}

export default function ClaimGuestPosts() {
  const router = useRouter();
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    setKeys(collectKeys());
  }, []);

  async function onClaim() {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult('');
    let claimed = 0;
    try {
      for (const key of keys) {
        const editToken = localStorage.getItem(key);
        if (!editToken) continue;
        const res = await fetch('/api/auth/claim', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ editToken }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          if (data.matched) {
            claimed += Number(data.topics || 0) + Number(data.replies || 0);
            localStorage.removeItem(key);
          }
        } else if (res.status === 429) {
          setError(data.error || '操作太频繁，请稍后再试');
          break;
        }
      }
      const left = collectKeys();
      setKeys(left);
      setResult(claimed > 0 ? `已认领 ${claimed} 条内容。` : '没有找到可认领的游客内容。');
      if (claimed > 0) router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  if (keys.length === 0 && !result) {
    return <p className="hint">没有检测到本浏览器里的游客发帖记录。</p>;
  }

  return (
    <div>
      {keys.length > 0 && (
        <>
          <p>
            检测到本浏览器有 <strong>{keys.length}</strong> 条游客发帖/回复记录，可以把它们认领到这个账号下。
          </p>
          <div className="form-actions">
            <button type="button" className="btn btn-primary btn-small" disabled={busy} onClick={() => void onClaim()}>
              {busy ? '认领中…' : '认领游客内容'}
            </button>
          </div>
        </>
      )}
      {result && <p className="notice" style={{ marginTop: 12 }}>{result}</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  );
}
