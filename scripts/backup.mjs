import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2];
    if (/^".*"$/.test(v) || /^'.*'$/.test(v)) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}
loadEnv(path.join(root, '.env.local'));

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('[backup] DATABASE_URL missing');
  process.exit(1);
}

const candidates = [process.env.PG_DUMP_PATH, 'D:/PostgreSQL/18/bin/pg_dump.exe', 'pg_dump'].filter(Boolean);
let pgDump = null;
for (const c of candidates) {
  if (c === 'pg_dump') {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) {
      pgDump = c;
      break;
    }
  } else if (fs.existsSync(c)) {
    pgDump = c;
    break;
  }
}
if (!pgDump) {
  console.error('[backup] pg_dump not found; set PG_DUMP_PATH');
  process.exit(1);
}

const dir = path.join(root, 'backups');
fs.mkdirSync(dir, { recursive: true });

// pg_dump rejects unknown query params (e.g. ?schema=public), keep only ones it accepts
const parsed = new URL(url);
const cleanUrl = new URL(parsed.toString());
cleanUrl.search = '';
for (const k of ['sslmode', 'connect_timeout']) {
  if (parsed.searchParams.has(k)) cleanUrl.searchParams.set(k, parsed.searchParams.get(k));
}

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
const file = path.join(dir, `luntan-${stamp}.sql`);

const r = spawnSync(
  pgDump,
  ['--dbname=' + cleanUrl.toString(), '--format=plain', '--no-owner', '--no-privileges', '--file=' + file],
  { encoding: 'utf8' }
);
if (r.status !== 0) {
  console.error('[backup] pg_dump failed:', r.stderr || r.stdout);
  try {
    fs.unlinkSync(file);
  } catch {}
  process.exit(1);
}
const size = fs.statSync(file).size;
if (size < 200) {
  console.error('[backup] dump suspiciously small:', size, 'bytes');
  process.exit(1);
}
console.log(`[backup] OK backups/${path.basename(file)} (${(size / 1024).toFixed(1)} KB)`);

const all = fs
  .readdirSync(dir)
  .filter((f) => /^luntan-\d{8}-\d{6}\.sql$/.test(f))
  .sort()
  .reverse();
for (const old of all.slice(7)) {
  fs.unlinkSync(path.join(dir, old));
  console.log('[backup] pruned', old);
}
