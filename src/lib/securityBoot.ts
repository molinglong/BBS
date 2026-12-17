import { WEAK_PASSWORD_LIST } from './weakPasswords';
import { base32Decode } from './totp';

const g = globalThis as unknown as { __luntanAdminEnvChecked?: boolean };
const WEAK_SET = new Set(WEAK_PASSWORD_LIST.split('\n'));

function adminPasswordProblem(pw: string | undefined): string | null {
  if (!pw) return 'ADMIN_PASSWORD 未设置';
  if (pw.length < 16) return `ADMIN_PASSWORD 仅 ${pw.length} 位，建议 ≥24 位随机串`;
  const lower = pw.toLowerCase();
  if (WEAK_SET.has(lower)) return 'ADMIN_PASSWORD 在常见弱口令列表中';
  if (lower.includes('password') || lower.includes('admin') || lower.includes('luntan') || lower.includes('123456')) {
    return 'ADMIN_PASSWORD 含有可猜词段，建议用纯随机串';
  }
  return null;
}

export function checkAdminEnv(): void {
  if (g.__luntanAdminEnvChecked) return;
  g.__luntanAdminEnvChecked = true;

  const pwProblem = adminPasswordProblem(process.env.ADMIN_PASSWORD);
  if (pwProblem) {
    console.warn(`[security] 管理员口令强度不足: ${pwProblem}（可用 openssl rand -base64 24 生成）`);
  }

  const totpRaw = process.env.ADMIN_TOTP_SECRET;
  if (!totpRaw) {
    console.warn('[security] 未配置 ADMIN_TOTP_SECRET，管理后台仅单因素口令保护（建议开启 TOTP 二次验证）');
  } else if (!base32Decode(totpRaw)) {
    console.error('[security] ADMIN_TOTP_SECRET 不是合法 Base32，管理登录将拒绝服务直到修正');
  }
}

export function getAdminTotpSecret(): { configured: false } | { configured: true; secret: Buffer | null } {
  const raw = process.env.ADMIN_TOTP_SECRET;
  if (!raw) return { configured: false };
  const secret = base32Decode(raw);
  return { configured: true, secret: secret && secret.length >= 10 ? secret : null };
}
