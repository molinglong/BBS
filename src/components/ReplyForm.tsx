'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

const REPLIES_PER_PAGE = 50;

export default function ReplyForm({ topicId, needsPasscode }: { topicId: number; needsPasscode: boolean }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem('luntan:username');
    if (saved) setUsername(saved);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch(`/api/topics/${topicId}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorName: username, body, passcode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '回复失败，请稍后再试');
        return;
      }
      localStorage.setItem('luntan:username', username.trim());
      localStorage.setItem(`luntan:edit:reply:${data.id}`, data.editToken);
      const lastPage = Math.max(1, Math.ceil((Number(data.replyCount) || 0) / REPLIES_PER_PAGE));
      setBody('');
      router.push(`/t/${topicId}?page=${lastPage}#reply-${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="form card reply-form" onSubmit={onSubmit}>
      <h3>回复</h3>
      <div className="field">
        <label htmlFor="rf-username">用户名</label>
        <input
          id="rf-username"
          type="text"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          maxLength={20}
          placeholder="随便起个名字，浏览器会记住"
          autoComplete="off"
          required
        />
      </div>
      {needsPasscode && (
        <div className="field">
          <label htmlFor="rf-passcode">发帖口令</label>
          <input
            id="rf-passcode"
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            placeholder="全站统一口令，向管理员获取"
            autoComplete="off"
            required
          />
        </div>
      )}
      <div className="field">
        <label htmlFor="rf-body">内容</label>
        <textarea
          id="rf-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={5000}
          rows={5}
          placeholder="写回复……（最多 5000 字）"
          required
        />
      </div>
      {error && <p className="form-error">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? '发送中…' : '发表回复'}
        </button>
      </div>
    </form>
  );
}
