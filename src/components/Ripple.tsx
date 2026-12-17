'use client';

import { useEffect } from 'react';

/**
 * Material Design 风格的点击波纹（Google ripple）。
 * 全局挂载一次：在 document 上代理 pointerdown，为可点击控件生成
 * 按点击点为圆心、铺满控件的扩散圆，松手后淡出。
 * 波纹层挂在 body 下（position: fixed），不改动 React 管理的 DOM 子节点。
 */

const HOST_SELECTOR = [
  'button',
  '.btn',
  '.board-tab',
  '.page-num',
  '.nav-link',
  '.nav-gear',
  '.nav-auth',
  '.sort-toggle',
  '.sort-link',
  '.sub-page-btn',
  '.sub-more-btn',
  '.sub-meta-btn',
  '.like-btn',
  '[data-ripple]',
].join(',');

type RippleHandle = { release: () => void };

export default function Ripple() {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) return;

    const active = new Set<RippleHandle>();

    function spawn(host: Element, clientX: number, clientY: number): RippleHandle | null {
      if (host.matches(':disabled, [aria-disabled="true"]')) return null;
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const x = Math.min(Math.max(clientX - rect.left, 0), rect.width);
      const y = Math.min(Math.max(clientY - rect.top, 0), rect.height);
      const radius = Math.hypot(
        Math.max(x, rect.width - x),
        Math.max(y, rect.height - y),
      );

      const layer = document.createElement('span');
      layer.className = 'ripple-layer';
      layer.setAttribute('aria-hidden', 'true');
      layer.style.left = `${rect.left}px`;
      layer.style.top = `${rect.top}px`;
      layer.style.width = `${rect.width}px`;
      layer.style.height = `${rect.height}px`;
      layer.style.color = getComputedStyle(host).color;

      const wave = document.createElement('span');
      wave.className = 'ripple-wave';
      const d = Math.max(radius * 2, 1);
      wave.style.left = `${x - radius}px`;
      wave.style.top = `${y - radius}px`;
      wave.style.width = `${d}px`;
      wave.style.height = `${d}px`;

      layer.appendChild(wave);
      document.body.appendChild(layer);
      // 强制回流，保证后续 class 切换触发过渡
      void layer.offsetWidth;
      layer.classList.add('is-active');

      let released = false;
      const handle: RippleHandle = {
        release() {
          if (released) return;
          released = true;
          active.delete(handle);
          layer.classList.remove('is-active');
          layer.classList.add('is-leaving');
          let removed = false;
          const cleanup = () => {
            if (removed) return;
            removed = true;
            layer.remove();
          };
          wave.addEventListener('transitionend', (ev) => {
            if (ev.propertyName === 'opacity') cleanup();
          });
          window.setTimeout(cleanup, 420);
        },
      };
      active.add(handle);
      return handle;
    }

    let current: RippleHandle | null = null;

    function onPointerDown(e: PointerEvent) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!(e.target instanceof Element)) return;
      const host = e.target.closest(HOST_SELECTOR);
      if (!host) return;
      // 上一次未释放的波纹先收掉
      current?.release();
      current = spawn(host, e.clientX, e.clientY);
    }

    function onPointerEnd() {
      current?.release();
      current = null;
    }

    function onScroll() {
      current?.release();
      current = null;
      for (const h of Array.from(active)) h.release();
    }

    // 键盘触发（Enter/Space 产生的 click，detail === 0）：从中心扩散一次
    function onKeyClick(e: MouseEvent) {
      if (e.detail !== 0) return;
      if (!(e.target instanceof Element)) return;
      const host = e.target.closest(HOST_SELECTOR);
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const h = spawn(host, rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (h) window.setTimeout(h.release, 140);
    }

    document.addEventListener('pointerdown', onPointerDown, { passive: true });
    document.addEventListener('pointerup', onPointerEnd, { passive: true });
    document.addEventListener('pointercancel', onPointerEnd, { passive: true });
    document.addEventListener('click', onKeyClick, { passive: true });
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onPointerEnd);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerup', onPointerEnd);
      document.removeEventListener('pointercancel', onPointerEnd);
      document.removeEventListener('click', onKeyClick);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onPointerEnd);
      current?.release();
      for (const h of Array.from(active)) h.release();
    };
  }, []);

  return null;
}
