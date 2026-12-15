export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

function charLen(s: string): number {
  return [...s].length;
}

export function validateId(input: unknown): number | null {
  const s = typeof input === 'number' ? String(input) : typeof input === 'string' ? input : '';
  if (!/^[1-9]\d{0,15}$/.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export function validateUsername(input: unknown): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: '请输入用户名' };
  const v = input.trim();
  if (charLen(v) < 1) return { ok: false, error: '请输入用户名' };
  if (charLen(v) > 20) return { ok: false, error: '用户名最多 20 个字' };
  if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: '用户名包含非法字符' };
  return { ok: true, value: v };
}

export function validateTitle(input: unknown): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: '请输入标题' };
  const v = input.trim();
  if (charLen(v) < 2) return { ok: false, error: '标题至少 2 个字' };
  if (charLen(v) > 80) return { ok: false, error: '标题最多 80 个字' };
  if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: '标题包含非法字符' };
  return { ok: true, value: v };
}

export function validateBody(input: unknown, max: number, label: string): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: `请输入${label}` };
  const v = input.replace(/\r\n?/g, '\n').trim();
  if (charLen(v) < 1) return { ok: false, error: `请输入${label}` };
  if (charLen(v) > max) return { ok: false, error: `${label}最多 ${max} 个字` };
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v)) return { ok: false, error: `${label}包含非法字符` };
  return { ok: true, value: v };
}
