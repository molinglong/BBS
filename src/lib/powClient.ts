import { sha256Hex } from './sha256';

export async function solvePow(): Promise<{ challenge: string; nonce: string }> {
  const res = await fetch('/api/challenge', { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok || typeof data.challenge !== 'string') {
    throw new Error('challenge failed');
  }
  const challenge: string = data.challenge;
  const difficulty: string = typeof data.difficulty === 'string' && data.difficulty ? data.difficulty : '0000';
  for (let n = 0; n < 5_000_000; n++) {
    const nonce = String(n);
    if (sha256Hex(`${challenge}:${nonce}`).startsWith(difficulty)) {
      return { challenge, nonce };
    }
  }
  throw new Error('pow failed');
}
