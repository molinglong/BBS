export async function notify(text: string): Promise<void> {
  const url = process.env.NOTIFY_WEBHOOK_URL;
  if (!url) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        msgtype: 'text',
        msg_type: 'text',
        text: { content: text },
        content: { text },
      }),
    });
    clearTimeout(timer);
  } catch (e) {
    console.error('[notify] failed:', e instanceof Error ? e.message : e);
  }
}
