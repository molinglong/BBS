import crypto from 'node:crypto';

export const ADMIN_COOKIE = 'luntan_admin';
export const PASS_COOKIE = 'luntan_pass';
export const EDIT_WINDOW_MS = 15 * 60 * 1000;

export function generateEditToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function tokensMatch(token: string | undefined | null, storedHash: string): boolean {
  if (!token) return false;
  const a = Buffer.from(hashToken(token), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function verifyAdminPassword(input: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || !input) return false;
  return safeEqual(input, expected);
}

export function createAdminCookieValue(): string {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) throw new Error('ADMIN_SECRET is not set');
  return crypto.createHmac('sha256', secret).update('luntan-admin-v1').digest('hex');
}

export function isAdminCookie(value: string | undefined): boolean {
  const secret = process.env.ADMIN_SECRET;
  if (!value || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update('luntan-admin-v1').digest('hex');
  return safeEqual(value, expected);
}

export function verifyPostPasscode(input: string): boolean {
  const expected = process.env.POST_PASSCODE;
  if (!expected || !input) return false;
  return safeEqual(input, expected);
}

export function createPassCookieValue(): string {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) throw new Error('ADMIN_SECRET is not set');
  return crypto.createHmac('sha256', secret).update('luntan-pass-v1').digest('hex');
}

export function isPassCookie(value: string | undefined): boolean {
  const secret = process.env.ADMIN_SECRET;
  if (!value || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update('luntan-pass-v1').digest('hex');
  return safeEqual(value, expected);
}
