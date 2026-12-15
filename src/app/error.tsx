'use client';

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="empty empty-page">
      <h1>出错了</h1>
      <p>页面加载失败，请稍后重试。</p>
      <button type="button" className="btn btn-primary" onClick={() => reset()}>
        重试
      </button>
    </div>
  );
}
