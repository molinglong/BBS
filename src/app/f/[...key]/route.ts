import { NextRequest } from 'next/server';
import { readImageFile } from '@/lib/uploads';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, ctx: { params: Promise<{ key: string[] }> }) {
  const { key } = await ctx.params;
  const joined = (key ?? []).join('/');
  const file = await readImageFile(joined);
  if (!file) return new Response('Not Found', { status: 404 });

  return new Response(new Uint8Array(file.buf), {
    status: 200,
    headers: {
      'Content-Type': file.mime,
      'Content-Length': String(file.buf.byteLength),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
