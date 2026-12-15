import { getPool } from '@/db';

const ZERO_WIDTH = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g;
const STRIP_FOR_MATCH = /[\s\p{P}\p{S}]+/gu;

export function normalizeForMatch(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(ZERO_WIDTH, '').replace(STRIP_FOR_MATCH, '');
}

type ACNode = { next: Map<string, number>; fail: number; out: boolean };

type LexiconCache = { ready: Promise<void> | null; builtAt: number; nodes: ACNode[] | null };

const g = globalThis as unknown as { __luntanLexicon?: LexiconCache };
const TTL_MS = 60_000;

function buildAutomaton(words: Iterable<string>): ACNode[] {
  const nodes: ACNode[] = [{ next: new Map(), fail: 0, out: false }];
  for (const raw of words) {
    const w = normalizeForMatch(raw);
    if (!w) continue;
    let cur = 0;
    for (const ch of w) {
      let nxt = nodes[cur].next.get(ch);
      if (nxt === undefined) {
        nxt = nodes.length;
        nodes.push({ next: new Map(), fail: 0, out: false });
        nodes[cur].next.set(ch, nxt);
      }
      cur = nxt;
    }
    nodes[cur].out = true;
  }
  const queue: number[] = [];
  for (const child of nodes[0].next.values()) {
    nodes[child].fail = 0;
    queue.push(child);
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const u = queue[qi];
    for (const [ch, v] of nodes[u].next) {
      let f = nodes[u].fail;
      while (f !== 0 && !nodes[f].next.has(ch)) f = nodes[f].fail;
      const t = nodes[f].next.get(ch);
      nodes[v].fail = t !== undefined && t !== v ? t : 0;
      if (nodes[nodes[v].fail].out) nodes[v].out = true;
      queue.push(v);
    }
  }
  return nodes;
}

function containsSensitive(nodes: ACNode[], text: string): boolean {
  const s = normalizeForMatch(text);
  if (!s) return false;
  let cur = 0;
  for (const ch of s) {
    while (cur !== 0 && !nodes[cur].next.has(ch)) cur = nodes[cur].fail;
    const nxt = nodes[cur].next.get(ch);
    if (nxt !== undefined) cur = nxt;
    if (nodes[cur].out) return true;
  }
  return false;
}

async function getAutomaton(): Promise<ACNode[]> {
  const cache = (g.__luntanLexicon ??= { ready: null, builtAt: 0, nodes: null });
  const now = Date.now();
  if (cache.nodes && now - cache.builtAt < TTL_MS) return cache.nodes;
  if (!cache.ready) {
    cache.ready = (async () => {
      try {
        const r = await getPool().query<{ word: string }>(
          `SELECT w.word FROM sensitive_words w
           JOIN sensitive_sources s ON s.id = w.source_id
           WHERE s.enabled
           UNION
           SELECT word FROM sensitive_custom_words`
        );
        cache.nodes = buildAutomaton(r.rows.map((x) => x.word));
        cache.builtAt = Date.now();
      } finally {
        cache.ready = null;
      }
    })();
  }
  await cache.ready;
  return cache.nodes as ACNode[];
}

export async function hasSensitiveText(text: string): Promise<boolean> {
  const nodes = await getAutomaton();
  return containsSensitive(nodes, text);
}

export function invalidateLexiconCache(): void {
  const cache = g.__luntanLexicon;
  if (cache) {
    cache.nodes = null;
    cache.builtAt = 0;
  }
}
