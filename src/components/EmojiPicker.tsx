'use client';

import { useEffect, useRef, useState } from 'react';

const GROUPS: { label: string; emojis: string[] }[] = [
  {
    label: '笑脸',
    emojis: [
      '😀', '😄', '😂', '🤣', '😊', '😍', '🥰', '😘',
      '😎', '🤔', '😅', '😭', '😡', '🥺', '😴', '🤗',
      '😳', '🙃', '😇', '🤩', '😏', '😢', '😤', '🤯',
      '🥳', '😋', '😜', '😆', '😬', '😔', '🤢', '🤪',
    ],
  },
  {
    label: '手势',
    emojis: [
      '👍', '👎', '👏', '🙏', '🤝', '👌', '✌️', '🤞',
      '👋', '💪', '🙌', '👀', '🤘', '🤙', '👊', '👈',
      '👐', '💅', '🤲', '🤟',
    ],
  },
  {
    label: '符号 / 物件',
    emojis: [
      '❤️', '🔥', '✨', '🎉', '💯', '⭐', '✅', '❌',
      '❓', '❗', '💡', '📌', '🔒', '🚀', '🌈', '☕',
      '🍺', '🍉', '🐶', '🐱', '🌙', '☀️', '⚡', '🎁',
      '🎂', '🍀', '🌊', '🧠', '📝', '🛠️', '😈', '💀',
    ],
  },
];

export function insertEmojiAtCursor(
  el: HTMLTextAreaElement | HTMLInputElement | null,
  emoji: string,
  value: string,
  setValue: (next: string) => void
) {
  if (!el) {
    setValue(value + emoji);
    return;
  }
  const start = el.selectionStart ?? value.length;
  const end = el.selectionEnd ?? value.length;
  const next = value.slice(0, start) + emoji + value.slice(end);
  setValue(next);
  requestAnimationFrame(() => {
    try {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    } catch {}
  });
}

export default function EmojiPicker({
  onPick,
  placement = 'down',
  align = 'left',
  label = '插入表情',
}: {
  onPick: (emoji: string) => void;
  placement?: 'up' | 'down';
  align?: 'left' | 'right';
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onDocDown(e: MouseEvent | TouchEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('touchstart', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('touchstart', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <span className={`emoji-wrap${open ? ' is-open' : ''}`} ref={wrapRef}>
      <button
        type="button"
        className="emoji-btn"
        aria-label={label}
        aria-expanded={open}
        title={label}
        onClick={() => setOpen((v) => !v)}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          width="1.15em"
          height="1.15em"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="square"
          strokeLinejoin="miter"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.5 14.2c.9 1.3 2 1.9 3.5 1.9s2.6-.6 3.5-1.9" />
          <path d="M9.2 9.8v1.4M14.8 9.8v1.4" />
        </svg>
      </button>
      {open && (
        <div
          className={`emoji-panel emoji-panel-${placement} emoji-panel-${align}`}
          role="dialog"
          aria-label="选择表情"
        >
          {GROUPS.map((g) => (
            <div key={g.label} className="emoji-group">
              <div className="emoji-group-label">{g.label}</div>
              <div className="emoji-grid">
                {g.emojis.map((e) => (
                  <button
                    key={e}
                    type="button"
                    className="emoji-item"
                    aria-label={`表情 ${e}`}
                    onClick={() => onPick(e)}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
