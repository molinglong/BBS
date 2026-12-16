'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { IconPlus } from '@/components/icons';

type Source = { id: string; label: string; enabled: boolean; word_count: number };

export default function AdminLexicon({ sources, customWords }: { sources: Source[]; customWords: string[] }) {
  const router = useRouter();
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request(method: string, body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/admin/lexicon', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败');
        return false;
      }
      return true;
    } catch {
      setError('网络错误，请重试');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    const ok = await request('POST', { word });
    if (ok) {
      setWord('');
      router.refresh();
    }
  }

  async function onRemove(w: string) {
    const ok = await request('DELETE', { word: w });
    if (ok) router.refresh();
  }

  async function onToggle(sourceId: string, enabled: boolean) {
    const ok = await request('PATCH', { sourceId, enabled });
    if (ok) router.refresh();
  }

  return (
    <div>
      <div className="lexicon-custom">
        <h3 style={{ margin: 0, fontSize: 15 }}>自定义词</h3>
        <form className="lexicon-add" onSubmit={onAdd}>
          <input
            type="text"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            maxLength={100}
            placeholder="输入要补充的词（命中同样进待审）"
          />
          <button type="submit" className="btn btn-small btn-primary" disabled={busy || !word.trim()}>
            <IconPlus /> 添加
          </button>
        </form>
        {customWords.length === 0 ? (
          <p className="hint">还没有自定义词。</p>
        ) : (
          <div className="lexicon-words">
            {customWords.map((w) => (
              <span key={w} className="lexicon-word">
                {w}
                <button type="button" onClick={() => onRemove(w)} disabled={busy} aria-label={`删除 ${w}`}>
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {error && <p className="form-error">{error}</p>}
      </div>
      <div className="lexicon-sources">
        {sources.map((s) => (
          <div key={s.id} className={`lexicon-source${s.enabled ? ' is-on' : ''}`}>
            <div>
              <strong>{s.label}</strong>
              <span className="lexicon-count">{s.word_count} 词</span>
            </div>
            <button
              type="button"
              className={`btn btn-small${s.enabled ? ' btn-danger' : ''}`}
              disabled={busy}
              onClick={() => onToggle(s.id, !s.enabled)}
            >
              {s.enabled ? '停用' : '启用'}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
