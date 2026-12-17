// 管理后台 TOTP 工具：
//   node scripts/admin-totp.mjs gen          生成新密钥 + otpauth:// 二维码链接
//   node scripts/admin-totp.mjs uri <secret> 输出 otpauth:// 链接
//   node scripts/admin-totp.mjs code <secret> 输出当前 6 位验证码
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(input) {
  const clean = input.toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '');
  if (!clean || !/^[A-Z2-7]+$/.test(clean)) throw new Error('invalid base32 secret');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateSecret() {
  const bytes = crypto.randomBytes(20);
  let out = '';
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function totpAt(secret, step) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', secret).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

function uriFor(secret, account = 'admin', issuer = 'luntan') {
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?${params.toString()}`;
}

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'gen') {
  const secret = generateSecret();
  console.log(`ADMIN_TOTP_SECRET=${secret}`);
  console.log(`otpauth_uri=${uriFor(secret)}`);
} else if (cmd === 'uri' && arg) {
  console.log(uriFor(arg.trim()));
} else if (cmd === 'code' && arg) {
  const secret = base32Decode(arg.trim());
  console.log(totpAt(secret, Math.floor(Date.now() / 30000)));
} else {
  console.error('usage: node scripts/admin-totp.mjs gen | uri <secret> | code <secret>');
  process.exit(1);
}
