'use client';

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import CapWidget, { type CapWidgetHandle } from '@/components/CapWidget';

export type CapModalHandle = {
  ask: () => Promise<string | null>;
};

const CapModal = forwardRef<CapModalHandle>(function CapModal(_props, ref) {
  const [open, setOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'solving' | 'error'>('solving');
  const resolverRef = useRef<((token: string | null) => void) | null>(null);
  const widgetRef = useRef<CapWidgetHandle | null>(null);

  const finish = useCallback((token: string | null) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOpen(false);
    resolve?.(token);
  }, []);

  useImperativeHandle(ref, () => ({
    ask() {
      if (resolverRef.current) return Promise.resolve(null);
      return new Promise<string | null>((resolve) => {
        resolverRef.current = resolve;
        setStatus('solving');
        setAttempt((a) => a + 1);
        setOpen(true);
      });
    },
  }));

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setStatus('solving');
    void (async () => {
      const token = await widgetRef.current?.getToken();
      if (cancelled) return;
      if (token) finish(token);
      else setStatus('error');
    })();
    return () => {
      cancelled = true;
    };
  }, [open, attempt, finish]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') finish(null);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, finish]);

  useEffect(
    () => () => {
      resolverRef.current?.(null);
      resolverRef.current = null;
    },
    []
  );

  if (!open) return null;

  return (
    <div
      className="cap-modal-overlay"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) finish(null);
      }}
    >
      <div className="cap-modal" role="dialog" aria-modal="true" aria-labelledby="cap-modal-title">
        <h2 id="cap-modal-title" className="cap-modal-title">
          人机验证
        </h2>
        <p className="cap-modal-desc">
          {status === 'error' ? '验证未通过，请重试。' : '请完成验证，通过后将自动发送。'}
        </p>
        <div className="cap-modal-widget">
          <CapWidget key={attempt} ref={widgetRef} />
        </div>
        <div className="cap-modal-actions">
          {status === 'error' && (
            <button
              type="button"
              className="btn btn-primary btn-small"
              onClick={() => {
                setStatus('solving');
                setAttempt((a) => a + 1);
              }}
            >
              重试
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-small" onClick={() => finish(null)}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
});

export default CapModal;
