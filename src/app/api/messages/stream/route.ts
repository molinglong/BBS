import { NextRequest } from 'next/server';
import { getPool } from '@/db';
import { userFromRequest } from '@/lib/userAuth';
import { getMaxDmMessageId } from '@/lib/dm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const POLL_MS = 2000;
const HEARTBEAT_MS = 15000;
const BATCH_LIMIT = 100;

function parseCursor(v: string | null | undefined): number | null {
  if (!v) return null;
  if (!/^\d{1,15}$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

export async function GET(req: NextRequest) {
  const user = await userFromRequest(req);
  if (!user) return new Response('unauthorized', { status: 401 });

  const url = new URL(req.url);
  const lastEventId = req.headers.get('last-event-id');
  const afterParam = parseCursor(url.searchParams.get('after'));
  let cursor: number | null = parseCursor(lastEventId) ?? afterParam;
  const userId = user.id;
  if (cursor === null) {
    try {
      cursor = await getMaxDmMessageId(userId);
    } catch (e) {
      console.error('[dm stream] init cursor failed', e);
      return new Response('server error', { status: 500 });
    }
  }

  const encoder = new TextEncoder();
  let closed = false;
  let wake: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          closed = true;
        }
      };
      const onAbort = () => {
        closed = true;
        if (wake) wake();
      };
      req.signal.addEventListener('abort', onAbort, { once: true });

      let heartbeat = Date.now();
      send('retry: 2000\n\n');

      while (!closed) {
        try {
          const r = await getPool().query<{
            id: string;
            body: string;
            created_at: Date;
            sender_id: string;
            other_name: string;
            is_friend: boolean;
          }>(
            `SELECT d.id, d.body, d.created_at, d.sender_id, u.username AS other_name,
                    EXISTS(
                      SELECT 1 FROM follows f1
                      JOIN follows f2 ON f2.follower_id = f1.followee_id AND f2.followee_id = f1.follower_id
                      WHERE f1.follower_id = $1 AND f1.followee_id = u.id
                    ) AS is_friend
             FROM direct_messages d
             JOIN conversations c ON c.id = d.conversation_id
             JOIN users u ON u.id = CASE WHEN c.user_low = $1 THEN c.user_high ELSE c.user_low END
             WHERE (c.user_low = $1 OR c.user_high = $1) AND d.id > $2
             ORDER BY d.id ASC
             LIMIT $3`,
            [userId, cursor, BATCH_LIMIT]
          );
          for (const row of r.rows) {
            const id = Number(row.id);
            if (id <= (cursor ?? 0)) continue;
            cursor = id;
            const payload = JSON.stringify({
              id,
              fromMe: Number(row.sender_id) === userId,
              conversationWith: row.other_name,
              body: row.body,
              createdAt: new Date(row.created_at).toISOString(),
              read: false,
              isFriend: row.is_friend,
            });
            send(`id: ${id}\ndata: ${payload}\n\n`);
          }
          if (Date.now() - heartbeat >= HEARTBEAT_MS) {
            heartbeat = Date.now();
            send(': ping\n\n');
          }
        } catch (e) {
          console.error('[dm stream] poll failed', e);
        }

        if (closed) break;
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => {
            wake = null;
            resolve();
          }, POLL_MS);
          wake = () => {
            clearTimeout(t);
            wake = null;
            resolve();
          };
        });
      }

      try {
        controller.close();
      } catch {}
    },
    cancel() {
      closed = true;
      if (wake) wake();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
