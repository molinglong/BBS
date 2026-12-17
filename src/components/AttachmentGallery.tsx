'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { AttachmentView } from '@/lib/attachmentTypes';
import { IconChevronLeft, IconChevronRight, IconX } from '@/components/icons';

const REPORT_REASONS = ['色情低俗', '暴力血腥', '违法广告', '侵权盗图', '其他'];
const MIN_SCALE = 1;
const MAX_SCALE = 5;
const ZOOM_STEP = 0.5;

type Tf = { scale: number; tx: number; ty: number };
const IDENTITY: Tf = { scale: 1, tx: 0, ty: 0 };

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

type PinchState = {
  s0: number;
  baseCx: number; // 未变换图片布局中心在视口中的 X
  baseCy: number;
  ux: number; // 捏合中点对应的“图像坐标”（相对图片中心）
  uy: number;
  dist0: number;
};

type DragState = {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  tx0: number;
  ty0: number;
  moved: boolean;
  time: number;
};

export default function AttachmentGallery({
  items,
  canReport = false,
}: {
  items: AttachmentView[];
  canReport?: boolean;
}) {
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [tf, setTf] = useState<Tf>(IDENTITY);
  const tfRef = useRef<Tf>(IDENTITY);
  const [dragging, setDragging] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadErr, setLoadErr] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  const [detail, setDetail] = useState('');
  const [reportBusy, setReportBusy] = useState(false);
  const [reportErr, setReportErr] = useState('');
  const [reportMsg, setReportMsg] = useState('');

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragRef = useRef<DragState | null>(null);
  const pinchRef = useRef<PinchState | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const count = items.length;

  const applyTf = useCallback((next: Tf) => {
    tfRef.current = next;
    setTf(next);
  }, []);

  const resetZoom = useCallback(() => applyTf(IDENTITY), [applyTf]);

  const clampTf = useCallback((t: Tf): Tf => {
    if (t.scale <= 1.001) return IDENTITY;
    const img = imgRef.current;
    const bw = img?.clientWidth ?? 0;
    const bh = img?.clientHeight ?? 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const maxTx = Math.max(0, (bw * t.scale - vw) / 2 + 16);
    const maxTy = Math.max(0, (bh * t.scale - vh) / 2 + 16);
    return { scale: t.scale, tx: clamp(t.tx, -maxTx, maxTx), ty: clamp(t.ty, -maxTy, maxTy) };
  }, []);

  /** 以视口坐标 (clientX, clientY) 为锚点缩放到 nextScale（光标/双指下的像素不动） */
  const zoomAt = useCallback(
    (clientX: number, clientY: number, nextScale: number) => {
      const cur = tfRef.current;
      const scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
      if (scale <= 1.001) {
        applyTf(IDENTITY);
        return;
      }
      const img = imgRef.current;
      if (!img) {
        applyTf({ scale, tx: cur.tx, ty: cur.ty });
        return;
      }
      const rect = img.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const factor = scale / cur.scale;
      applyTf(clampTf({ scale, tx: cur.tx + dx * (1 - factor), ty: cur.ty + dy * (1 - factor) }));
    },
    [applyTf, clampTf]
  );

  const zoomAtCenter = useCallback(
    (nextScale: number) => zoomAt(window.innerWidth / 2, window.innerHeight / 2, nextScale),
    [zoomAt]
  );

  const close = useCallback(() => setOpenIdx(null), []);
  const step = useCallback(
    (delta: number) =>
      setOpenIdx((i) => (i === null || count === 0 ? i : (i + delta + count) % count)),
    [count]
  );

  // 切换图片 / 关闭时复位缩放、加载态、举报面板
  useEffect(() => {
    applyTf(IDENTITY);
    setLoaded(false);
    setLoadErr(false);
    setAttempt(0);
    setDragging(false);
    pointersRef.current.clear();
    dragRef.current = null;
    pinchRef.current = null;
    lastTapRef.current = null;
    setReporting(false);
    setReportErr('');
    setReportMsg('');
    setDetail('');
    setReason(REPORT_REASONS[0]);
  }, [openIdx, applyTf]);

  useEffect(() => {
    if (openIdx !== null && openIdx >= count) setOpenIdx(null);
  }, [openIdx, count]);

  // 预加载相邻图片
  useEffect(() => {
    if (openIdx === null || count < 2) return;
    for (const d of [1, -1]) {
      const it = items[(openIdx + d + count) % count];
      if (it) {
        const im = new Image();
        im.src = it.url;
      }
    }
  }, [openIdx, count, items]);

  // 键盘：Esc 关闭/复位，← → 切图，+ - 缩放，0 复位
  useEffect(() => {
    if (openIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
      if (typing) {
        if (e.key === 'Escape') {
          setReporting(false);
          t.blur();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (reporting) setReporting(false);
        else if (tfRef.current.scale > 1.001) resetZoom();
        else close();
      } else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowRight') step(1);
      else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAtCenter(tfRef.current.scale + ZOOM_STEP);
      } else if (e.key === '-') {
        e.preventDefault();
        zoomAtCenter(tfRef.current.scale - ZOOM_STEP);
      } else if (e.key === '0') {
        resetZoom();
      }
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [openIdx, close, step, reporting, resetZoom, zoomAtCenter]);

  // 滚轮缩放（非 passive 才能 preventDefault）
  useEffect(() => {
    if (openIdx === null) return;
    const el = stageRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (loadErr) return;
      e.preventDefault();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const factor = Math.exp(-delta * 0.0015);
      zoomAt(e.clientX, e.clientY, tfRef.current.scale * factor);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [openIdx, zoomAt, loadErr]);

  function onPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (reporting || loadErr) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    if (pointersRef.current.size === 2) {
      const pts = [...pointersRef.current.values()];
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dist0 = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const cur = tfRef.current;
      const img = imgRef.current;
      let baseCx = midX;
      let baseCy = midY;
      if (img) {
        const rect = img.getBoundingClientRect();
        baseCx = rect.left + rect.width / 2 - cur.tx;
        baseCy = rect.top + rect.height / 2 - cur.ty;
      }
      pinchRef.current = {
        s0: cur.scale,
        baseCx,
        baseCy,
        ux: (midX - (baseCx + cur.tx)) / cur.scale,
        uy: (midY - (baseCy + cur.ty)) / cur.scale,
        dist0,
      };
      dragRef.current = null;
      setDragging(false);
      return;
    }

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        startX: e.clientX,
        startY: e.clientY,
        tx0: tfRef.current.tx,
        ty0: tfRef.current.ty,
        moved: false,
        time: Date.now(),
      };
    }
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const pinch = pinchRef.current;
    if (pinch && pointersRef.current.size >= 2) {
      const pts = [...pointersRef.current.values()].slice(0, 2);
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const scale = clamp(pinch.s0 * (dist / pinch.dist0), MIN_SCALE, MAX_SCALE);
      const tx = midX - pinch.baseCx - pinch.ux * scale;
      const ty = midY - pinch.baseCy - pinch.uy * scale;
      applyTf(clampTf({ scale, tx, ty }));
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      if (tfRef.current.scale > 1.001) setDragging(true);
    }
    if (tfRef.current.scale > 1.001) {
      applyTf(clampTf({ scale: tfRef.current.scale, tx: drag.tx0 + dx, ty: drag.ty0 + dy }));
    }
  }

  function endPointer(e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
    if (pointersRef.current.size < 2) pinchRef.current = null;

    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      setDragging(false);
      if (!cancelled && drag.pointerType !== 'mouse' && tfRef.current.scale <= 1.001) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        const dt = Date.now() - drag.time;
        // 轻扫切图
        if (drag.moved) {
          if (Math.abs(dx) >= 50 && Math.abs(dy) < 60 && dt < 600) {
            step(dx > 0 ? -1 : 1);
            return;
          }
        } else {
          // 双击/双触缩放
          const now = Date.now();
          const last = lastTapRef.current;
          if (last && now - last.t < 320 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 40) {
            lastTapRef.current = null;
            if (tfRef.current.scale > 1.001) resetZoom();
            else zoomAt(e.clientX, e.clientY, 2.2);
          } else {
            lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
          }
        }
      }
    }

    if (pointersRef.current.size === 1) {
      // 双指松开一指：重建拖拽起点，避免画面跳动
      const [id, p] = [...pointersRef.current.entries()][0];
      dragRef.current = {
        pointerId: id,
        pointerType: e.pointerType,
        startX: p.x,
        startY: p.y,
        tx0: tfRef.current.tx,
        ty0: tfRef.current.ty,
        moved: true,
        time: Date.now(),
      };
    }
  }

  async function submitReport(e: FormEvent) {
    e.preventDefault();
    if (reportBusy || openIdx === null) return;
    const it = items[openIdx];
    if (!it) return;
    if (reason === '其他' && !detail.trim()) {
      setReportErr('请填写举报说明');
      return;
    }
    setReportErr('');
    setReportBusy(true);
    try {
      const res = await fetch('/api/attachments/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attachmentId: it.id, reason, detail }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setReportErr(typeof data.error === 'string' && data.error ? data.error : '举报失败，请稍后再试');
        return;
      }
      setReportMsg(data.duplicate ? '你已举报过这张图片，管理员会尽快处理' : '举报已提交，管理员会尽快处理');
      setReporting(false);
    } catch {
      setReportErr('网络错误，请重试');
    } finally {
      setReportBusy(false);
    }
  }

  if (count === 0) return null;
  const cur = openIdx !== null ? items[openIdx] : null;
  const zoomed = tf.scale > 1.001;

  return (
    <>
      <div className="att-gallery">
        {items.map((it, idx) => (
          <button
            key={it.id}
            type="button"
            className="att-thumb"
            onClick={() => setOpenIdx(idx)}
            aria-label={`查看图片 ${idx + 1}/${count}`}
            title="点击查看大图"
          >
            <img src={it.url} alt={`图片 ${idx + 1}`} loading="lazy" decoding="async" />
          </button>
        ))}
      </div>

      {cur && openIdx !== null && (
        <div className="att-lightbox" role="dialog" aria-modal="true" aria-label="图片预览" onClick={close}>
          <div
            ref={stageRef}
            className={`att-lightbox-stage${zoomed ? ' is-zoomed' : ''}${dragging ? ' is-dragging' : ''}`}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              if (loadErr) return;
              if (tfRef.current.scale > 1.001) resetZoom();
              else zoomAt(e.clientX, e.clientY, 2.2);
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endPointer(e, false)}
            onPointerCancel={(e) => endPointer(e, true)}
          >
            {!loaded && !loadErr && <div className="att-lightbox-state">加载中…</div>}
            {loadErr && (
              <div className="att-lightbox-state att-lightbox-error">
                <p>图片加载失败</p>
                <button
                  type="button"
                  className="att-bar-btn"
                  onClick={() => {
                    setLoadErr(false);
                    setLoaded(false);
                    setAttempt((a) => a + 1);
                  }}
                >
                  重试
                </button>
              </div>
            )}
            <img
              key={`${cur.id}-${attempt}`}
              ref={imgRef}
              className="att-lightbox-img"
              src={cur.url}
              alt={`图片 ${openIdx + 1}/${count}`}
              draggable={false}
              style={{
                transform: `translate(${tf.tx}px, ${tf.ty}px) scale(${tf.scale})`,
                visibility: loaded && !loadErr ? 'visible' : 'hidden',
              }}
              onLoad={() => setLoaded(true)}
              onError={() => setLoadErr(true)}
            />
          </div>

          <button
            type="button"
            className="att-lightbox-btn att-lightbox-close"
            aria-label="关闭"
            title="关闭 (Esc)"
            onClick={(e) => {
              e.stopPropagation();
              close();
            }}
          >
            <IconX />
          </button>

          {count > 1 && (
            <>
              <button
                type="button"
                className="att-lightbox-btn att-lightbox-prev"
                aria-label="上一张"
                title="上一张 (←)"
                onClick={(e) => {
                  e.stopPropagation();
                  step(-1);
                }}
              >
                <IconChevronLeft />
              </button>
              <button
                type="button"
                className="att-lightbox-btn att-lightbox-next"
                aria-label="下一张"
                title="下一张 (→)"
                onClick={(e) => {
                  e.stopPropagation();
                  step(1);
                }}
              >
                <IconChevronRight />
              </button>
            </>
          )}

          <div className="att-lightbox-footer" onClick={(e) => e.stopPropagation()}>
            {count > 1 && (
              <div className="att-lightbox-thumbs" role="tablist" aria-label="图片列表">
                {items.map((it, idx) => (
                  <button
                    key={it.id}
                    type="button"
                    className={`att-lightbox-thumb${idx === openIdx ? ' is-active' : ''}`}
                    onClick={() => setOpenIdx(idx)}
                    aria-label={`第 ${idx + 1} 张`}
                    aria-current={idx === openIdx ? 'true' : undefined}
                  >
                    <img src={it.url} alt="" loading="lazy" draggable={false} />
                  </button>
                ))}
              </div>
            )}
            <div className="att-lightbox-bar">
              <div className="att-zoom-group" role="group" aria-label="缩放">
                <button
                  type="button"
                  className="att-zoom-btn"
                  aria-label="缩小"
                  title="缩小 (-)"
                  disabled={!loaded || tf.scale <= 1.001}
                  onClick={() => zoomAtCenter(tf.scale - ZOOM_STEP)}
                >
                  −
                </button>
                <span className="att-zoom-pct mono" aria-live="polite">
                  {Math.round(tf.scale * 100)}%
                </span>
                <button
                  type="button"
                  className="att-zoom-btn"
                  aria-label="放大"
                  title="放大 (+)"
                  disabled={!loaded || tf.scale >= MAX_SCALE - 0.001}
                  onClick={() => zoomAtCenter(tf.scale + ZOOM_STEP)}
                >
                  +
                </button>
                <button
                  type="button"
                  className="att-bar-btn"
                  disabled={!loaded || tf.scale <= 1.001}
                  title="适应屏幕 (Esc)"
                  onClick={resetZoom}
                >
                  适应
                </button>
              </div>
              <span className="mono att-lb-counter">
                {openIdx + 1} / {count}
              </span>
              <a className="att-bar-btn" href={cur.url} target="_blank" rel="noreferrer">
                查看原图
              </a>
              <a className="att-bar-btn" href={cur.url} download={cur.url.split('/').pop() || 'image'}>
                下载
              </a>
              {reportMsg ? (
                <span className="att-report-msg" role="status">
                  {reportMsg}
                </span>
              ) : canReport ? (
                <button
                  type="button"
                  className="att-report-btn"
                  onClick={() => {
                    setReporting(true);
                    setReportErr('');
                    setReportMsg('');
                  }}
                >
                  举报
                </button>
              ) : (
                <a href="/login" className="att-report-login">
                  登录后举报
                </a>
              )}
            </div>
          </div>

          {reporting && (
            <div
              className="att-report-wrap"
              onClick={(e) => {
                e.stopPropagation();
                if (!reportBusy) setReporting(false);
              }}
            >
              <form className="att-report-box" onSubmit={submitReport} onClick={(e) => e.stopPropagation()}>
                <h3 className="att-report-title">举报这张图片</h3>
                <label className="att-report-field">
                  <span>举报原因</span>
                  <select value={reason} onChange={(e) => setReason(e.target.value)}>
                    {REPORT_REASONS.map((x) => (
                      <option key={x} value={x}>
                        {x}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="att-report-field">
                  <span>补充说明（{reason === '其他' ? '必填' : '选填'}）</span>
                  <textarea
                    value={detail}
                    onChange={(e) => setDetail(e.target.value)}
                    maxLength={200}
                    rows={3}
                    placeholder="最多 200 字"
                  />
                </label>
                {reportErr && (
                  <p className="att-report-error" role="alert">
                    {reportErr}
                  </p>
                )}
                <div className="att-report-actions">
                  <button type="submit" className="btn btn-primary btn-small" disabled={reportBusy}>
                    {reportBusy ? '提交中…' : '提交举报'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-small btn-ghost"
                    disabled={reportBusy}
                    onClick={() => setReporting(false)}
                  >
                    取消
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </>
  );
}
