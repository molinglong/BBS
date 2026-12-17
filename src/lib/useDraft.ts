'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

const PREFIX = 'luntan:draft:';
const VERSION = 1;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_DELAY_MS = 400;

type Stored<T> = { v: number; ts: number; d: T };

export function isStringDraft(d: unknown): d is string {
  return typeof d === 'string';
}

export function isRecord(d: unknown): d is Record<string, unknown> {
  return !!d && typeof d === 'object' && !Array.isArray(d);
}

export function clearDraftKey(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {}
}

export function useDraft<T>(
  key: string,
  initial: T,
  opts: {
    delay?: number;
    maxAgeMs?: number;
    validate?: (d: unknown) => d is T;
    isBlank?: (d: T) => boolean;
  } = {}
) {
  const [value, setValue] = useState<T>(initial);
  const [restored, setRestored] = useState(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const touchedRef = useRef(false);
  const initialRef = useRef(initial);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const delay = opts.delay ?? DEFAULT_DELAY_MS;
  const maxAge = opts.maxAgeMs ?? DEFAULT_MAX_AGE_MS;

  useEffect(() => {
    let cancelled = false;
    touchedRef.current = false;
    setRestored(false);
    let loaded = false;
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(PREFIX + key);
    } catch {}
    if (raw) {
      let parsed: Stored<T> | null = null;
      try {
        parsed = JSON.parse(raw) as Stored<T>;
      } catch {
        parsed = null;
      }
      const validator = optsRef.current.validate;
      const blankCheck =
        optsRef.current.isBlank ??
        ((d: T) => typeof d === 'string' && (d as unknown as string).trim() === '');
      const fresh =
        !!parsed &&
        parsed.v === VERSION &&
        typeof parsed.ts === 'number' &&
        'd' in parsed &&
        Date.now() - parsed.ts <= maxAge &&
        (!validator || validator(parsed.d)) &&
        !blankCheck(parsed.d);
      if (fresh && parsed) {
        loaded = true;
        if (!cancelled) {
          setValue(parsed.d);
          setRestored(true);
        }
      } else {
        try {
          localStorage.removeItem(PREFIX + key);
        } catch {}
      }
    }
    if (!cancelled) {
      if (!loaded) setValue(initialRef.current);
      setLoadedKey(key);
    }
    return () => {
      cancelled = true;
    };
  }, [key, maxAge]);

  useEffect(() => {
    if (loadedKey !== key) return;
    if (!touchedRef.current) return;
    const blankCheck =
      optsRef.current.isBlank ??
      ((d: T) => typeof d === 'string' && (d as unknown as string).trim() === '');
    if (blankCheck(value)) {
      try {
        localStorage.removeItem(PREFIX + key);
      } catch {}
      return;
    }
    const timer = setTimeout(() => {
      try {
        const payload: Stored<T> = { v: VERSION, ts: Date.now(), d: value };
        localStorage.setItem(PREFIX + key, JSON.stringify(payload));
      } catch {}
    }, delay);
    return () => clearTimeout(timer);
  }, [value, loadedKey, key, delay]);

  const setDraft = useCallback((updater: T | ((prev: T) => T)) => {
    touchedRef.current = true;
    setValue(updater);
  }, []);

  const clear = useCallback(() => {
    touchedRef.current = false;
    clearDraftKey(key);
    setRestored(false);
    setValue(initialRef.current);
  }, [key]);

  return [value, setDraft, { restored, clear }] as const;
}
