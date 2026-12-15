import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.chdir(root);
fs.mkdirSync(path.join(root, 'logs'), { recursive: true });
const logStream = fs.createWriteStream(path.join(root, 'logs', 'forum.log'), { flags: 'a' });

function log(msg) {
  const line = `[${new Date().toISOString()}] [supervisor] ${msg}\n`;
  process.stdout.write(line);
  logStream.write(line);
}

const mig = spawnSync(process.execPath, [path.join(root, 'scripts', 'migrate.mjs')], { stdio: 'inherit' });
if (mig.status !== 0) {
  log('migration failed, exiting');
  process.exit(1);
}
const lexImp = spawnSync(process.execPath, [path.join(root, 'scripts', 'import-lexicon.mjs')], { stdio: 'inherit' });
if (lexImp.status !== 0) {
  log('lexicon import failed, exiting');
  process.exit(1);
}

const port = process.env.PORT || '3457';
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
let stopping = false;
let child = null;
let restarts = [];

function startChild() {
  log(`starting next on 0.0.0.0:${port}`);
  child = spawn(process.execPath, [nextBin, 'start', '-H', '0.0.0.0', '-p', port], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env,
  });
  child.stdout.on('data', (d) => {
    process.stdout.write(d);
    logStream.write(d);
  });
  child.stderr.on('data', (d) => {
    process.stderr.write(d);
    logStream.write(d);
  });
  child.on('exit', (code, signal) => {
    log(`next exited code=${code} signal=${signal}`);
    if (stopping) return;
    const now = Date.now();
    restarts = restarts.filter((t) => now - t < 60_000);
    restarts.push(now);
    if (restarts.length > 10) {
      log('too many restarts in 60s, waiting 30s');
      setTimeout(startChild, 30_000);
    } else {
      setTimeout(startChild, 2_000);
    }
  });
}

function shutdown() {
  if (stopping) return;
  stopping = true;
  log('shutting down');
  if (child && !child.killed) {
    try {
      child.kill();
    } catch {}
  }
  logStream.end(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGBREAK', shutdown);
startChild();
