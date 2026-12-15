'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

type Category = { id: number; name: string };

export default function NewTopicForm({ categories, needsPasscode }: { categories: Category[]; needsPasscode: boolean }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [passcode, setPasscode] = useState('');
  const [categoryId, setCategoryId] = useState<number>(categories[0]?.id ?? 0);
  const [title, setTitle] = useState('');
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
      const res = await fetch('/api/topics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ categoryId, authorName: username, title, body, passcode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '发布失败，请稍后再试');
        return;
      }
      localStorage.setItem('luntan:username', username.trim());
      localStorage.setItem(`luntan:edit:topic:${data.id}`, data.editToken);
      router.push(`/t/${data.id}`);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="form card" onSubmit={onSubmit}>
      <div className="field">
        <label htmlFor="nt-username">用户名</label>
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
      {needsPasscode && (
        <div className="field">
          <label htmlFor="nt-passcode">发帖口令</label>
          <input
            id="nt-passcode"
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
        <label htmlFor="nt-category">板块</label>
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
      <div className="field">
        <label htmlFor="nt-title">标题</label>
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
      <div className="field">
        <label htmlFor="nt-body">内容</label>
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
      {error && <p className="form-error">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? '发布中…' : '发布'}
        </button>
      </div>
      <p className="hint">v1 无需注册登录，填写用户名即可发言；发帖后 15 分钟内可凭当前浏览器编辑或删除。</p>
    </form>
  );
}
