'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

const REPLIES_PER_PAGE = 50;

export default function ReplyForm({ topicId }: { topicId: number }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [body, setBody] = useState('');
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const startedAt = useRef(0);

  useEffect(() => {
    startedAt.current = Date.now();
    const saved = localStorage.getItem('luntan:username');
    if (saved) setUsername(saved);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const res = await fetch(`/api/topics/${topicId}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authorName: username,
          body,
          hp,
          elapsedMs: Date.now() - startedAt.current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '回复失败，请稍后再试');
        return;
      }
      localStorage.setItem('luntan:username', username.trim());
      localStorage.setItem(`luntan:edit:reply:${data.id}`, data.editToken);
      setBody('');
      if (data.pending) {
        setNotice('回复含敏感词，已提交管理员审核，通过后显示。');
        router.refresh();
        return;
      }
      const lastPage = Math.max(1, Math.ceil((Number(data.replyCount) || 0) / REPLIES_PER_PAGE));
      router.push(`/t/${topicId}?page=${lastPage}#reply-${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="detail-grid reply-form-wrap" onSubmit={onSubmit}>
      <div className="reply-form-label">发表回复</div>
      <div className="reply-form-fields">
        <div className="form-control-narrow">
          <input
            id="rf-username"
            type="text"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            maxLength={20}
            placeholder="用户名（浏览器会记住）"
            aria-label="用户名"
            autoComplete="off"
            required
          />
        </div>
        <div>
          <textarea
            id="rf-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={5000}
            rows={5}
            placeholder="写下你的回复……（最多 5000 字）"
            aria-label="回复内容"
            required
          />
        </div>
        <div className="hp-field" aria-hidden="true">
          <label htmlFor="rf-hp">网站</label>
          <input id="rf-hp" type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" />
        </div>
        {notice && <p className="notice">{notice}</p>}
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? '发送中…' : '提交回复'}
          </button>
        </div>
      </div>
    </form>
  );
}
