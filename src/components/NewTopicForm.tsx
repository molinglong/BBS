'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { solvePow } from '@/lib/powClient';
import { IconPlus } from '@/components/icons';
import AuthorAvatar from '@/components/AuthorAvatar';

type Category = { id: number; name: string };

export default function NewTopicForm({
  categories,
  currentUsername = null,
}: {
  categories: Category[];
  currentUsername?: string | null;
}) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id ?? 0);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const startedAt = useRef(0);
  const isUser = !!currentUsername;

  useEffect(() => {
    startedAt.current = Date.now();
    const saved = localStorage.getItem('luntan:username');
    if (saved) setUsername(saved);
  }, []);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const pow = isUser ? null : await solvePow().catch(() => null);
      if (!isUser && !pow) {
        setError('人机验证失败，请重试');
        return;
      }
      const res = await fetch('/api/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          categoryId,
          authorName: username,
          title,
          body,
          hp,
          elapsedMs: Date.now() - startedAt.current,
          pow,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '发布失败，请稍后再试');
        return;
      }
      if (!isUser) {
        localStorage.setItem('luntan:username', username.trim());
        localStorage.setItem(`luntan:edit:topic:${data.id}`, data.editToken);
      }
      router.push(`/t/${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="form-grid" onSubmit={onSubmit}>
      <div className="form-row">
        <label htmlFor="nt-category">板块</label>
        <div className="form-control-narrow">
          <select
            id="nt-category"
            value={categoryId}
            onChange={(e) => setCategoryId(Number(e.target.value))}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isUser ? (
        <div className="form-row">
          <span className="form-label">作者</span>
          <div className="auth-identity">
            <AuthorAvatar name={currentUsername} isUser className="avatar-sm" />
            <span>{currentUsername}</span>
            <span className="hint">已登录，免人机验证</span>
          </div>
        </div>
      ) : (
        <div className="form-row">
          <label htmlFor="nt-username">用户名</label>
          <div className="form-control-narrow">
            <input
              id="nt-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              maxLength={20}
              placeholder="随便起个名字，浏览器会记住"
              autoComplete="off"
              required
            />
          </div>
        </div>
      )}

      <div className="form-row">
        <label htmlFor="nt-title">标题</label>
        <div>
          <input
            id="nt-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
            placeholder="2-80 个字"
            required
          />
        </div>
      </div>

      <div className="form-row">
        <label htmlFor="nt-body">内容</label>
        <div>
          <textarea
            id="nt-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={10000}
            rows={10}
            placeholder="写点什么……（最多 10000 字）"
            required
          />
        </div>
      </div>

      <div className="hp-field" aria-hidden="true">
        <label htmlFor="nt-hp">网站</label>
        <input id="nt-hp" type="text" name="website" value={hp} onChange={(e) => setHp(e.target.value)} tabIndex={-1} autoComplete="off" />
      </div>

      {error && (
        <div className="form-row">
          <div />
          <p className="form-error">{error}</p>
        </div>
      )}

      <div className="form-row">
        <div />
        <div className="form-actions">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <IconPlus /> {submitting ? '发布中…' : '发布帖子'}
          </button>
        </div>
      </div>
    </form>
  );
}
