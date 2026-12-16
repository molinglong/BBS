export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;

const RESERVED_EXACT = new Set([
  'admin',
  'administrator',
  'root',
  'moderator',
  'mod',
  'webmaster',
  'owner',
  'staff',
  'system',
  'official',
  '管理员',
  '管理',
  '版主',
  '超管',
  '超级管理员',
  '站长',
  '官方',
]);
const RESERVED_PART = /管理员|版主|超管|站长|官方/;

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
  const v = input.replace(ZERO_WIDTH, '').trim();
  if (charLen(v) < 1) return { ok: false, error: '请输入用户名' };
  if (charLen(v) > 20) return { ok: false, error: '用户名最多 20 个字' };
  if (/[\u0000-\u001f\u007f]/.test(v)) return { ok: false, error: '用户名包含非法字符' };
  const lower = v.toLowerCase();
  if (RESERVED_EXACT.has(lower) || /^admin/i.test(v) || RESERVED_PART.test(v)) {
    return { ok: false, error: '该用户名不可用，请换一个' };
  }
  return { ok: true, value: v };
}

export function validateTitle(input: unknown): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: '请输入标题' };
  const v = input.replace(ZERO_WIDTH, '').trim();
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

export function validatePassword(input: unknown): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: '请输入密码' };
  if (input.length < 8) return { ok: false, error: '密码至少 8 位' };
  if (input.length > 128) return { ok: false, error: '密码最多 128 位' };
  return { ok: true, value: input };
}

export function checkBotSignals(data: Record<string, unknown>): string | null {
  if (typeof data.hp !== 'string' || data.hp.length > 0) return '请求无效';
  if (typeof data.elapsedMs !== 'number' || !Number.isFinite(data.elapsedMs) || data.elapsedMs < 800) {
    return '请求无效，请刷新页面后重试';
  }
  return null;
}
