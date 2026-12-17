import { WEAK_PASSWORD_LIST } from './weakPasswords';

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

const WEAK_SET = new Set(WEAK_PASSWORD_LIST.split('\n'));

function isSequential(s: string): boolean {
  const codes = [...s].map((c) => c.codePointAt(0) ?? 0);
  let asc = true;
  let desc = true;
  for (let i = 1; i < codes.length; i++) {
    if (codes[i] - codes[i - 1] !== 1) asc = false;
    if (codes[i - 1] - codes[i] !== 1) desc = false;
  }
  return asc || desc;
}

function isRepeatedUnit(s: string): boolean {
  for (let p = 1; p <= 4 && p < s.length; p++) {
    if (s.length % p !== 0) continue;
    const unit = s.slice(0, p);
    if (unit.repeat(s.length / p) === s) return true;
  }
  return false;
}

export function passwordPolicyError(password: string, username?: string): string | null {
  const lower = password.toLowerCase();
  if (/^(.)\1+$/s.test(password)) return '密码过于简单，不能全部是相同字符';
  if (/^[0-9]+$/.test(password)) return '密码不能是纯数字';
  if (isSequential(lower)) return '密码过于简单，不能是连续字符';
  if (isRepeatedUnit(lower)) return '密码过于简单，不能是重复的字符组合';
  if (username) {
    const u = username.trim().toLowerCase();
    if (u.length >= 2 && lower.includes(u)) return '密码不能包含用户名';
  }
  if (WEAK_SET.has(lower)) return '密码太常见，请换一个更安全的密码';
  return null;
}

export function validatePassword(input: unknown, opts?: { username?: string }): Result<string> {
  if (typeof input !== 'string') return { ok: false, error: '请输入密码' };
  if (input.length < 8) return { ok: false, error: '密码至少 8 位' };
  if (input.length > 128) return { ok: false, error: '密码最多 128 位' };
  const policyError = passwordPolicyError(input, opts?.username);
  if (policyError) return { ok: false, error: policyError };
  return { ok: true, value: input };
}

export function checkBotSignals(data: Record<string, unknown>): string | null {
  if (typeof data.hp !== 'string' || data.hp.length > 0) return '请求无效';
  if (typeof data.elapsedMs !== 'number' || !Number.isFinite(data.elapsedMs) || data.elapsedMs < 800) {
    return '请求无效，请刷新页面后重试';
  }
  return null;
}
