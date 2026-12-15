'use client';

export default function ScrollToReplyButton() {
  function onClick() {
    const el = document.getElementById('rf-body') as HTMLTextAreaElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus();
    }
  }

  return (
    <button type="button" className="btn btn-ghost" onClick={onClick}>
      回复
    </button>
  );
}
