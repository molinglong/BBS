import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'backups-offsite');
fs.mkdirSync(dir, { recursive: true });

const key = path.join(os.homedir(), '.ssh', 'id_ed25519');
const remote = `root@${process.env.LUNTAN_VPS_HOST || 'lt.xn--dlqp70j.top'}`;
const opts = ['-i', key, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15'];

const latest = execFileSync(
  'ssh',
  [...opts, remote, 'ls -1t /opt/luntan-backups/luntan-*.sql.gz 2>/dev/null | head -1'],
  { encoding: 'utf8' }
).trim();
if (!latest) {
  console.error(`[${new Date().toISOString()}] no remote backup found`);
  process.exit(1);
}
const name = path.basename(latest);
const target = path.join(dir, name);
execFileSync('scp', [...opts, `${remote}:${latest}`, target], { stdio: 'pipe' });
const size = fs.statSync(target).size;
if (size < 200) {
  fs.unlinkSync(target);
  console.error(`[${new Date().toISOString()}] fetched file too small, discarded`);
  process.exit(1);
}

const all = fs
  .readdirSync(dir)
  .filter((f) => /^luntan-\d{8}-\d{6}\.sql\.gz$/.test(f))
  .sort()
  .reverse();
for (const old of all.slice(7)) {
  fs.unlinkSync(path.join(dir, old));
}
console.log(`[${new Date().toISOString()}] offsite backup OK ${name} (${(size / 1024).toFixed(1)} KB)`);
