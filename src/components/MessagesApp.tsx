'use client';

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthorAvatar from '@/components/AuthorAvatar';
import { IconMessage, IconSend } from '@/components/icons';
import type { ConversationItem, DmMessage, ThreadData } from '@/lib/dm';

type Props = {
  viewer: { username: string };
  initialConversations: ConversationItem[];
  initialActive: string | null;
  initialThread: ThreadData | null;
  initialCursor: number;
  initialFriends: { username: string }[];
  initialIncoming: { username: string }[];
};

type SseMessage = {
  id: number;
  fromMe: boolean;
  conversationWith: string;
  body: string;
  createdAt: string;
  read: boolean;
  isFriend?: boolean;
};

const TZ_OFFSET_MS = 8 * 3600_000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function shanghaiParts(iso: string) {
  const d = new Date(new Date(iso).getTime() + TZ_OFFSET_MS);
  return {
    y: d.getUTCFullYear(),
    m: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

function fmtDay(iso: string): string {
  const p = shanghaiParts(iso);
  return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
}

function fmtClock(iso: string): string {
  const p = shanghaiParts(iso);
  return `${pad2(p.hh)}:${pad2(p.mm)}`;
}

function fmtStamp(iso: string): string {
  const p = shanghaiParts(iso);
  return `${pad2(p.m)}-${pad2(p.d)} ${pad2(p.hh)}:${pad2(p.mm)}`;
}

function previewText(s: string): string {
  const flat = s.replace(/\s+/g, ' ').trim();
  return [...flat].slice(0, 40).join('');
}

function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

export default function MessagesApp({
  initialConversations,
  initialActive,
  initialThread,
  initialCursor,
  initialFriends,
  initialIncoming,
}: Props) {
  const router = useRouter();
  const [convs, setConvs] = useState<ConversationItem[]>(initialConversations);
  const [active, setActive] = useState<string | null>(initialActive);
  const [thread, setThread] = useState<ThreadData | null>(initialThread);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [conn, setConn] = useState<'connecting' | 'online' | 'offline'>('connecting');
  const [blockBusy, setBlockBusy] = useState(false);
  const [sideTab, setSideTab] = useState<'chats' | 'friends'>('chats');
  const [friends, setFriends] = useState<{ username: string }[]>(initialFriends);
  const [incoming, setIncoming] = useState<{ username: string }[]>(initialIncoming);
  const [friendBusy, setFriendBusy] = useState<string | null>(null);
  const [friendError, setFriendError] = useState('');
  const [strangerOpen, setStrangerOpen] = useState<boolean>(() => {
    const c = initialConversations.find((x) => sameName(x.username, initialActive));
    return !!c && !c.isFriend;
  });

  const activeRef = useRef<string | null>(active);
  const reqSeq = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const initialAfter = Math.max(
    initialCursor,
    initialThread && initialThread.messages.length > 0
      ? initialThread.messages[initialThread.messages.length - 1].id
      : 0
  );
  const cursorRef = useRef(initialAfter);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [active, thread?.messages.length]);

  useEffect(() => {
    if (!active) return;
    const c = convs.find((x) => sameName(x.username, active));
    if (c && !c.isFriend) setStrangerOpen(true);
  }, [active, convs]);

  function markRead(username: string) {
    void fetch('/api/messages/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username }),
    }).catch(() => {});
  }

  // SSR 渲染不产生已读副作用（避免预取误标），真正打开会话后由客户端标记已读
  useEffect(() => {
    if (!initialActive || !initialThread) return;
    const hasUnread = initialThread.messages.some((m) => !m.fromMe && !m.read);
    if (!hasUnread) return;
    markRead(initialActive);
    setConvs((prev) =>
      prev.map((c) => (sameName(c.username, initialActive) ? { ...c, unread: 0 } : c))
    );
    router.refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadThread(name: string) {
    const seq = ++reqSeq.current;
    setLoadingThread(true);
    setThreadError('');
    setSendError('');
    try {
      const res = await fetch(`/api/messages/with/${encodeURIComponent(name)}`);
      const data = await res.json().catch(() => ({}));
      if (seq !== reqSeq.current) return;
      if (!res.ok || !data.ok) {
        setThread(null);
        setThreadError(data.error || '加载失败，请稍后再试');
        return;
      }
      const t: ThreadData = data.thread;
      setThread(t);
      const lastId = t.messages.length > 0 ? t.messages[t.messages.length - 1].id : 0;
      cursorRef.current = Math.max(cursorRef.current, lastId);
      setConvs((prev) => {
        const found = prev.find((c) => sameName(c.username, name));
        if (!found) {
          if (t.messages.length === 0) return prev;
          return [
            {
              id: 0,
              username: t.counterpart.username,
              lastBody: t.messages[t.messages.length - 1].body,
              lastAt: t.messages[t.messages.length - 1].createdAt,
              lastFromMe: t.messages[t.messages.length - 1].fromMe,
              unread: 0,
              isFriend: t.isFriend,
            },
            ...prev,
          ];
        }
        return prev.map((c) => (sameName(c.username, name) ? { ...c, unread: 0 } : c));
      });
    } catch {
      if (seq === reqSeq.current) {
        setThread(null);
        setThreadError('网络错误，请稍后再试');
      }
    } finally {
      if (seq === reqSeq.current) setLoadingThread(false);
    }
  }

  function selectConversation(name: string) {
    if (sameName(activeRef.current, name)) return;
    activeRef.current = name;
    setActive(name);
    setThread(null);
    setDraft('');
    setSendError('');
    window.history.pushState({ dm: name }, '', `/messages/${encodeURIComponent(name)}`);
    void loadThread(name);
  }

  function backToList() {
    activeRef.current = null;
    setActive(null);
    setThread(null);
    setDraft('');
    setSendError('');
    reqSeq.current++;
    setLoadingThread(false);
    window.history.pushState({}, '', '/messages');
  }

  useEffect(() => {
    const onPop = () => {
      const m = window.location.pathname.match(/^\/messages\/([^/]+)\/?$/);
      if (m) {
        let name = m[1];
        try {
          name = decodeURIComponent(name);
        } catch {}
        if (sameName(activeRef.current, name)) return;
        activeRef.current = name;
        setActive(name);
        setThread(null);
        setSendError('');
        void loadThread(name);
      } else {
        activeRef.current = null;
        setActive(null);
        setThread(null);
        reqSeq.current++;
        setLoadingThread(false);
        setSendError('');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 实时连接
  const onIncomingRef = useRef<(m: SseMessage) => void>(() => {});
  onIncomingRef.current = (msg: SseMessage) => {
    cursorRef.current = Math.max(cursorRef.current, msg.id);
    const viewing = sameName(activeRef.current, msg.conversationWith);
    if (viewing) {
      setThread((prev) => {
        if (!prev || !sameName(prev.counterpart.username, msg.conversationWith)) return prev;
        if (prev.messages.some((x) => x.id === msg.id)) return prev;
        const next: DmMessage = {
          id: msg.id,
          fromMe: msg.fromMe,
          body: msg.body,
          createdAt: msg.createdAt,
          read: msg.read,
        };
        const unlocked = !msg.fromMe && !prev.isFriend;
        return {
          ...prev,
          messages: [...prev.messages, next],
          canSend: unlocked ? true : prev.canSend,
          reason: unlocked ? '' : prev.reason,
          isFriend: msg.isFriend === true ? true : prev.isFriend,
        };
      });
      if (!msg.fromMe) markRead(msg.conversationWith);
    }
    setConvs((prev) => {
      const found = prev.find((c) => sameName(c.username, msg.conversationWith));
      const rest = prev.filter((c) => c !== found);
      const base: ConversationItem = found ?? {
        id: 0,
        username: msg.conversationWith,
        lastBody: '',
        lastAt: msg.createdAt,
        lastFromMe: false,
        unread: 0,
        isFriend: false,
      };
      const next: ConversationItem = {
        ...base,
        username: found ? found.username : msg.conversationWith,
        lastBody: msg.body,
        lastAt: msg.createdAt,
        lastFromMe: msg.fromMe,
        unread: msg.fromMe ? base.unread : viewing ? 0 : base.unread + 1,
        isFriend: found ? found.isFriend : !!msg.isFriend,
      };
      return [next, ...rest];
    });
  };

  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/messages/stream?after=${initialAfter}`);
    es.onopen = () => setConn('online');
    es.onerror = () => setConn('offline');
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as SseMessage;
        if (parsed && typeof parsed.id === 'number') onIncomingRef.current(parsed);
      } catch {}
    };
    return () => es.close();
  }, [initialAfter]);

  async function handleSend(e?: FormEvent) {
    e?.preventDefault();
    const name = activeRef.current;
    const body = draft.trim();
    if (!name || !body || sending) return;
    setSending(true);
    setSendError('');
    try {
      const res = await fetch('/api/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: name, body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSendError(data.error || '发送失败，请稍后再试');
        return;
      }
      const msg: DmMessage = data.message;
      cursorRef.current = Math.max(cursorRef.current, msg.id);
      setThread((prev) => {
        if (!prev || !sameName(prev.counterpart.username, name)) return prev;
        if (prev.messages.some((x) => x.id === msg.id)) return prev;
        const messages = [...prev.messages, msg];
        const theyReplied = messages.some((x) => !x.fromMe);
        if (!prev.isFriend && !theyReplied) {
          return {
            ...prev,
            messages,
            canSend: false,
            reason: '你们还不是好友，对方回复前只能发送 1 条消息',
          };
        }
        return { ...prev, messages };
      });
      setConvs((prev) => {
        const found = prev.find((c) => sameName(c.username, name));
        const rest = prev.filter((c) => c !== found);
        const base: ConversationItem = found ?? {
          id: 0,
          username: name,
          lastBody: '',
          lastAt: msg.createdAt,
          lastFromMe: true,
          unread: 0,
          isFriend: thread?.isFriend ?? false,
        };
        return [
          { ...base, lastBody: msg.body, lastAt: msg.createdAt, lastFromMe: true, unread: 0 },
          ...rest,
        ];
      });
      setDraft('');
    } catch {
      setSendError('网络错误，请重试');
    } finally {
      setSending(false);
    }
  }

  function onInputKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSend();
    }
  }

  async function toggleBlock() {
    if (!thread || blockBusy) return;
    const target = thread.counterpart.username;
    const next = !thread.iBlocked;
    if (next && !window.confirm(`拉黑 ${target} 后将无法互发私信，确定拉黑吗？`)) return;
    setBlockBusy(true);
    setSendError('');
    try {
      const res = await fetch('/api/users/block', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: target, blocked: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setSendError(data.error || '操作失败，请稍后再试');
        return;
      }
      const r2 = await fetch(`/api/messages/with/${encodeURIComponent(target)}`);
      const d2 = await r2.json().catch(() => ({}));
      if (r2.ok && d2.ok) setThread(d2.thread);
    } catch {
      setSendError('网络错误，请重试');
    } finally {
      setBlockBusy(false);
    }
  }

  async function refreshConversations() {
    try {
      const res = await fetch('/api/messages/conversations');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok && Array.isArray(data.conversations)) {
        setConvs(data.conversations as ConversationItem[]);
      }
    } catch {}
  }

  async function refreshFriends() {
    try {
      const res = await fetch('/api/friends');
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        if (Array.isArray(data.friends)) {
          setFriends(data.friends.map((f: { username: string }) => ({ username: f.username })));
        }
        if (Array.isArray(data.incoming)) {
          setIncoming(data.incoming.map((f: { username: string }) => ({ username: f.username })));
        }
      }
    } catch {}
  }

  useEffect(() => {
    void refreshFriends();
    const t = setInterval(() => void refreshFriends(), 20000);
    const onFocus = () => void refreshFriends();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onFriendAction(name: string, action: 'accept' | 'ignore') {
    const key = name.toLowerCase();
    if (friendBusy) return;
    setFriendBusy(key);
    setFriendError('');
    try {
      const res = await fetch(`/api/friends/${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setFriendError(data.error || '操作失败，请稍后再试');
        return;
      }
      setIncoming((prev) => prev.filter((f) => !sameName(f.username, name)));
      if (action === 'accept') {
        setFriends((prev) =>
          prev.some((f) => sameName(f.username, name)) ? prev : [{ username: name }, ...prev]
        );
        await refreshConversations();
      }
      router.refresh();
    } catch {
      setFriendError('网络错误，请重试');
    } finally {
      setFriendBusy(null);
    }
  }

  const friendConvs = convs.filter((c) => c.isFriend);
  const strangerConvs = convs.filter((c) => !c.isFriend);
  const strangerUnread = strangerConvs.reduce((sum, c) => sum + c.unread, 0);

  function renderConv(c: ConversationItem) {
    const isActive = sameName(active, c.username);
    return (
      <li key={c.username.toLowerCase()}>
        <button
          type="button"
          className={`dm-conv${isActive ? ' is-active' : ''}`}
          onClick={() => selectConversation(c.username)}
          aria-current={isActive ? 'true' : undefined}
        >
          <AuthorAvatar name={c.username} isUser className="avatar-sm" />
          <span className="dm-conv-main">
            <span className="dm-conv-top">
              <span className="dm-conv-name">{c.username}</span>
              <span className="dm-conv-time mono">{fmtStamp(c.lastAt)}</span>
            </span>
            <span className="dm-conv-bottom">
              <span className="dm-conv-preview">
                {c.lastFromMe ? '我：' : ''}
                {previewText(c.lastBody)}
              </span>
              {c.unread > 0 && <span className="dm-unread">{c.unread > 99 ? '99+' : c.unread}</span>}
            </span>
          </span>
        </button>
      </li>
    );
  }

  const peerName = thread?.counterpart.username ?? active ?? '';
  const isThreadOpen = !!active;

  return (
    <div className={`dm-shell${isThreadOpen ? ' is-thread-open' : ''}`}>
      <aside className="dm-side">
        <div className="dm-side-head">
          <h1 className="dm-title">私信</h1>
          <span
            className={`dm-conn mono${conn === 'online' ? ' is-online' : ''}`}
            title={conn === 'online' ? '实时连接正常' : conn === 'connecting' ? '正在连接' : '连接断开，正在重连'}
          >
            {conn === 'online' ? '实时' : conn === 'connecting' ? '连接中' : '重连中'}
          </span>
        </div>
        <div className="dm-side-tabs" role="tablist" aria-label="私信导航">
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === 'chats'}
            className={`dm-side-tab${sideTab === 'chats' ? ' is-active' : ''}`}
            onClick={() => setSideTab('chats')}
          >
            会话
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={sideTab === 'friends'}
            className={`dm-side-tab${sideTab === 'friends' ? ' is-active' : ''}`}
            onClick={() => {
              setSideTab('friends');
              void refreshFriends();
            }}
          >
            好友
            {incoming.length > 0 && (
              <span className="nav-count">{incoming.length > 99 ? '99+' : incoming.length}</span>
            )}
          </button>
        </div>
        {sideTab === 'friends' ? (
          <div className="dm-side-body dm-friends-panel">
            {friendError && <div className="dm-send-error dm-friend-error">{friendError}</div>}
            {incoming.length > 0 && (
              <div className="dm-friend-section">
                <div className="dm-friend-section-title">
                  新的朋友 <span className="mono">{incoming.length}</span>
                </div>
                <ul className="dm-friend-list">
                  {incoming.map((f) => (
                    <li key={f.username.toLowerCase()} className="dm-friend-row">
                      <Link href={`/u/${encodeURIComponent(f.username)}`} className="dm-friend-user">
                        <AuthorAvatar name={f.username} isUser className="avatar-sm" />
                        <span className="dm-friend-name">{f.username}</span>
                      </Link>
                      <span className="dm-friend-actions">
                        <button
                          type="button"
                          className="btn btn-primary btn-small"
                          disabled={friendBusy === f.username.toLowerCase()}
                          onClick={() => void onFriendAction(f.username, 'accept')}
                        >
                          同意
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={friendBusy === f.username.toLowerCase()}
                          onClick={() => void onFriendAction(f.username, 'ignore')}
                        >
                          忽略
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="dm-friend-section">
              <div className="dm-friend-section-title">
                我的好友 <span className="mono">{friends.length}</span>
              </div>
              {friends.length === 0 ? (
                <div className="dm-empty-list">
                  还没有好友。
                  <br />
                  去用户主页点「加好友」。
                </div>
              ) : (
                <ul className="dm-friend-list">
                  {friends.map((f) => {
                    const conv = convs.find((c) => sameName(c.username, f.username));
                    return (
                      <li key={f.username.toLowerCase()}>
                        <button
                          type="button"
                          className="dm-conv dm-friend-conv"
                          onClick={() => {
                            setSideTab('chats');
                            selectConversation(f.username);
                          }}
                        >
                          <AuthorAvatar name={f.username} isUser className="avatar-sm" />
                          <span className="dm-conv-main">
                            <span className="dm-conv-name">{f.username}</span>
                          </span>
                          {conv && conv.unread > 0 && (
                            <span className="dm-unread">{conv.unread > 99 ? '99+' : conv.unread}</span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div className="dm-side-body">
            {convs.length === 0 ? (
              <div className="dm-empty-list">
                还没有私信。
                <br />
                去用户主页点「发私信」开始聊天。
              </div>
            ) : (
              <>
                {friendConvs.length > 0 && <ul className="dm-conv-list">{friendConvs.map(renderConv)}</ul>}
                {strangerConvs.length > 0 && (
                  <div className="dm-stranger">
                    <button
                      type="button"
                      className="dm-stranger-toggle"
                      aria-expanded={strangerOpen}
                      onClick={() => setStrangerOpen((v) => !v)}
                    >
                      <span>
                        陌生人消息 <span className="mono">({strangerConvs.length})</span>
                      </span>
                      <span className="dm-stranger-right">
                        {strangerUnread > 0 && (
                          <span className="dm-unread">{strangerUnread > 99 ? '99+' : strangerUnread}</span>
                        )}
                        <span className="mono" aria-hidden="true">
                          {strangerOpen ? '▾' : '▸'}
                        </span>
                      </span>
                    </button>
                    {strangerOpen && (
                      <ul className="dm-conv-list dm-stranger-list">{strangerConvs.map(renderConv)}</ul>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </aside>

      <section className="dm-main" aria-label="会话">
        {active ? (
          <>
            <div className="dm-thread-head">
              <button type="button" className="dm-back" onClick={backToList} aria-label="返回会话列表">
                ←
              </button>
              <Link
                href={`/u/${encodeURIComponent(peerName)}`}
                className="dm-peer"
                title={`查看 ${peerName} 的主页`}
              >
                <AuthorAvatar name={peerName} isUser className="avatar-sm" />
                <span className="dm-peer-name">{peerName}</span>
              </Link>
              {thread && !thread.blockedMe && (
                <button
                  type="button"
                  className="btn btn-small dm-block-btn"
                  disabled={blockBusy}
                  onClick={() => void toggleBlock()}
                >
                  {thread.iBlocked ? '取消拉黑' : '拉黑'}
                </button>
              )}
            </div>

            <div className="dm-messages" ref={listRef}>
              {loadingThread && !thread ? (
                <div className="dm-state">加载中…</div>
              ) : threadError && !thread ? (
                <div className="dm-state">{threadError}</div>
              ) : thread ? (
                thread.messages.length === 0 ? (
                  <div className="dm-state">还没有消息，发第一条打个招呼吧。</div>
                ) : (
                  thread.messages.map((m, i) => {
                    const prev = i > 0 ? thread.messages[i - 1] : null;
                    const day = fmtDay(m.createdAt);
                    const showDay = !prev || fmtDay(prev.createdAt) !== day;
                    return (
                      <Fragment key={m.id}>
                        {showDay && <div className="dm-day mono">{day}</div>}
                        <div className={`dm-row${m.fromMe ? ' is-mine' : ''}`}>
                          {!m.fromMe && (
                            <AuthorAvatar
                              name={thread.counterpart.username}
                              isUser
                              className="avatar-sm dm-avatar"
                            />
                          )}
                          <div className="dm-bubble-wrap">
                            <div className={`dm-bubble${m.fromMe ? ' is-mine' : ''}`}>{m.body}</div>
                            <div className="dm-meta mono">
                              {fmtClock(m.createdAt)}
                              {m.fromMe && <span> · {m.read ? '已读' : '未读'}</span>}
                            </div>
                          </div>
                        </div>
                      </Fragment>
                    );
                  })
                )
              ) : null}
            </div>

            {thread && (
              <form className="dm-composer" onSubmit={(e) => void handleSend(e)}>
                {!thread.isFriend && thread.canSend && (
                  <div className="dm-cant-send">你们还不是好友：对方回复前你只能发送 1 条消息，回复后自动解锁。</div>
                )}
                {!thread.canSend && (
                  <div className="dm-cant-send">{thread.reason || '当前无法发送私信'}</div>
                )}
                {sendError && <div className="dm-send-error">{sendError}</div>}
                <div className="dm-composer-row">
                  <textarea
                    className="dm-input"
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (sendError) setSendError('');
                    }}
                    onKeyDown={onInputKeyDown}
                    placeholder={
                      thread.canSend
                        ? `发消息给 ${thread.counterpart.username}（Enter 发送，Shift+Enter 换行）`
                        : '当前无法发送'
                    }
                    rows={2}
                    maxLength={1000}
                    disabled={!thread.canSend || sending}
                    aria-label="消息内容"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary dm-send"
                    disabled={!thread.canSend || sending || !draft.trim()}
                  >
                    <IconSend /> {sending ? '发送中' : '发送'}
                  </button>
                </div>
              </form>
            )}
          </>
        ) : (
          <div className="dm-placeholder">
            <IconMessage size={28} />
            <p>选择左侧会话开始聊天，或去用户主页点「发私信」。</p>
          </div>
        )}
      </section>
    </div>
  );
}
