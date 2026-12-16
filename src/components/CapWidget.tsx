'use client';

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type DetailedHTMLProps,
  type HTMLAttributes,
} from 'react';

type CapWidgetEl = HTMLElement & {
  token: string | null;
  solve(): Promise<{ success: boolean; token: string }>;
  reset(): void;
};

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'cap-widget': DetailedHTMLProps<HTMLAttributes<CapWidgetEl>, CapWidgetEl> & {
        'data-cap-api-endpoint'?: string;
        'data-cap-lang'?: string;
        required?: boolean | '';
      };
    }
  }
}

export type CapWidgetHandle = {
  getToken: () => Promise<string | null>;
};

let capLoaded: Promise<void> | null = null;

function loadCapWidget(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (!capLoaded) {
    window.CAP_CUSTOM_WASM_URL = '/cap/cap_wasm_bg.wasm';
    window.CAP_CUSTOM_HASHWX_URL = '/cap/hashwx.wasm';
    window.CAP_PAKO_URL = '/cap/pako_inflate.min.js';
    capLoaded = import('cap-widget').then(() => undefined);
  }
  return capLoaded;
}

const CapWidget = forwardRef<CapWidgetHandle>(function CapWidget(_props, ref) {
  const elRef = useRef<CapWidgetEl | null>(null);

  useEffect(() => {
    void loadCapWidget().catch(() => {});
  }, []);

  useImperativeHandle(ref, () => ({
    async getToken() {
      await loadCapWidget().catch(() => {});
      if (typeof customElements !== 'undefined') {
        try {
          await customElements.whenDefined('cap-widget');
        } catch {}
      }
      const el = elRef.current;
      if (!el || typeof el.solve !== 'function') return null;
      if (el.token) return el.token;
      try {
        const res = await el.solve();
        return res?.success && res.token ? res.token : null;
      } catch {
        return null;
      }
    },
  }));

  return <cap-widget ref={elRef} data-cap-api-endpoint="/api/cap/" data-cap-lang="zh-cn" required="" />;
});

export default CapWidget;
