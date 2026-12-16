'use client';

import { IconReply } from '@/components/icons';

export default function ScrollToReplyButton() {
  function onClick() {
    const el = document.getElementById('rf-body') as HTMLTextAreaElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  }

  return (
    <button type="button" className="btn btn-ghost" onClick={onClick} title="回复" aria-label="回复">
      <IconReply />
    </button>
  );
}
