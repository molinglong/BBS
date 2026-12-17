'use client';

export default function DraftNote({ onClear }: { onClear: () => void }) {
  return (
    <div className="draft-note">
      <span>已恢复上次未发布的草稿</span>
      <button type="button" className="btn btn-ghost btn-small" onClick={onClear}>
        清除草稿
      </button>
    </div>
  );
}
