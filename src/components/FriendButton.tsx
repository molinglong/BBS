'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import CapModal, { type CapModalHandle } from '@/components/CapModal';
import type { FriendState } from '@/lib/friends';

type FriendAction = 'request' | 'accept' | 'ignore' | 'cancel' | 'remove';

export default function FriendButton({
  username,
  initial,
}: {
  username: string;
  initial: FriendState;
}) {
  const router = useRouter();
  const capRef = useRef<CapModalHandle | null>(null);
  const [state, setState] = useState<FriendState>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function call(action: FriendAction) {
    const res = await fetch(`/api/friends/${encodeURIComponent(username)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function run(action: FriendAction) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { res, data } = await call(action);
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return;
      }
      if (data.state) setState(data.state as FriendState);
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  async function onRequest() {
    await run('request');
  }

  async function onAccept() {
    await run('accept');
  }

  async function onIgnore() {
    await run('ignore');
  }

  async function onCancel() {
    if (busy) return;
    if (!window.confirm(`确定取消对 ${username} 的好友申请吗？`)) return;
    await run('cancel');
  }

  async function onRemove() {
    if (busy) return;
    if (!window.confirm(`确定删除好友 ${username} 吗？删除后双方将解除关注关系。`)) return;
    await run('remove');
  }

  async function unfollowSend(capToken?: string) {
    const res = await fetch(`/api/users/${encodeURIComponent(username)}/follow`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(capToken ? { capToken } : {}),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  async function onUnfollow() {
    if (busy) return;
    if (!window.confirm(`确定取消关注 ${username} 吗？`)) return;
    setBusy(true);
    setError('');
    try {
      let { res, data } = await unfollowSend();
      if (!res.ok && data?.needCap) {
        const capToken = await capRef.current?.ask();
        if (!capToken) {
          setError('已取消人机验证');
          return;
        }
        ({ res, data } = await unfollowSend(capToken));
      }
      if (!res.ok || !data.ok) {
        setError(data.error || '操作失败，请稍后再试');
        return;
      }
      setState((prev) => ({
        ...prev,
        following: !!data.following,
        followsYou: !!data.followsYou,
        friend: false,
        outgoingPending: false,
      }));
      router.refresh();
    } catch {
      setError('网络错误，请重试');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <span className="follow-btn-wrap friend-btn-wrap">
        <span className="friend-actions">
          {state.friend ? (
            <>
              <span className="friend-badge" title="互相关注即为好友">
                好友
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={busy}
                onClick={() => void onRemove()}
              >
                删除好友
              </button>
            </>
          ) : state.incomingPending ? (
            <>
              <button
                type="button"
                className="btn btn-primary btn-small"
                disabled={busy}
                onClick={() => void onAccept()}
              >
                同意
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                disabled={busy}
                onClick={() => void onIgnore()}
              >
                忽略
              </button>
            </>
          ) : state.outgoingPending ? (
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              title="点击取消好友申请"
              onClick={() => void onCancel()}
            >
              已申请
            </button>
          ) : state.followsYou ? (
            <button
              type="button"
              className="btn btn-primary btn-small"
              disabled={busy}
              onClick={() => void onRequest()}
            >
              回关
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary btn-small"
              disabled={busy}
              onClick={() => void onRequest()}
            >
              加好友
            </button>
          )}
          {!state.friend && state.following && !state.outgoingPending && !state.incomingPending && (
            <button
              type="button"
              className="btn btn-ghost btn-small"
              disabled={busy}
              onClick={() => void onUnfollow()}
            >
              取消关注
            </button>
          )}
        </span>
        {!state.friend && state.incomingPending && <span className="hint">TA 请求加你为好友</span>}
        {!state.friend && !state.incomingPending && state.followsYou && (
          <span className="hint">TA 关注了你</span>
        )}
        {state.friend && <span className="hint">互相关注</span>}
        {error && <span className="follow-error">{error}</span>}
      </span>
      <CapModal ref={capRef} />
    </>
  );
}
