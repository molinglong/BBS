import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

for (const line of fs.existsSync(path.join(root, '.env.local'))
  ? fs.readFileSync(path.join(root, '.env.local'), 'utf8').split(/\r?\n/)
  : []) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('[lexicon] DATABASE_URL missing');
  process.exit(1);
}

const force = process.argv.includes('--force');
const lexiconDir = path.join(root, 'lexicon');
const manifestPath = path.join(lexiconDir, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const hash = crypto.createHash('sha256');
hash.update(fs.readFileSync(manifestPath));
const sourceWords = [];

function keepWord(w) {
  if ([...w].length < 2) return false;
  if (/^[\x20-\x7e]+$/.test(w) && w.length < 3) return false;
  if (w.length > 200) return false;
  return true;
}

for (const src of manifest.sources) {
  const file = path.join(lexiconDir, src.file);
  const raw = fs.readFileSync(file);
  hash.update(raw);
  const words = new Set();
  for (const line of raw.toString('utf8').split(/\r?\n/)) {
    const w = line.trim();
    if (!w || !keepWord(w)) continue;
    words.add(w);
  }
  sourceWords.push({ src, words });
}
const digest = hash.digest('hex');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query(`CREATE TABLE IF NOT EXISTS lexicon_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const prev = await client.query("SELECT value FROM lexicon_meta WHERE key = 'manifest_hash'");
  if (!force && prev.rowCount > 0 && prev.rows[0].value === digest) {
    console.log('[lexicon] up to date');
    await client.end();
    process.exit(0);
  }

  await client.query('BEGIN');
  try {
    await client.query('DELETE FROM sensitive_words');
    let total = 0;
    for (const { src, words } of sourceWords) {
      await client.query(
        `INSERT INTO sensitive_sources (id, label, enabled, word_count, sort_order)
         VALUES ($1, $2, $3, 0, $4)
         ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order`,
        [src.id, src.label, !!src.enabled, src.order]
      );
      const arr = [...words];
      for (let i = 0; i < arr.length; i += 1000) {
        const chunk = arr.slice(i, i + 1000);
        const values = chunk.map((_, idx) => `($1, $${idx + 2})`).join(',');
        await client.query(`INSERT INTO sensitive_words (source_id, word) VALUES ${values} ON CONFLICT DO NOTHING`, [
          src.id,
          ...chunk,
        ]);
      }
      await client.query('UPDATE sensitive_sources SET word_count = $2 WHERE id = $1', [src.id, chunkLen(arr)]);
      total += chunkLen(arr);
      console.log(`[lexicon] ${src.id}: ${chunkLen(arr)} words (enabled=${!!src.enabled})`);
    }
    await client.query(
      `INSERT INTO lexicon_meta (key, value) VALUES ('manifest_hash', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [digest]
    );
    await client.query('COMMIT');
    console.log(`[lexicon] imported ${total} words from ${sourceWords.length} sources`);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
} finally {
  await client.end();
}

function chunkLen(a) {
  return a.length;
}
