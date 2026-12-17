'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatTime } from '@/lib/format';
import CapModal, { type CapModalHandle } from '@/components/CapModal';
import { IconReply, IconTrash } from '@/components/icons';
import AuthorAvatar from '@/components/AuthorAvatar';
import ReplyActions from '@/components/ReplyActions';
import LikeButton from '@/components/LikeButton';
import EmojiPicker, { insertEmojiAtCursor } from '@/components/EmojiPicker';
import DraftNote from '@/components/DraftNote';
import RichText from '@/components/RichText';
import { isStringDraft, useDraft } from '@/lib/useDraft';
import type { AttachmentView } from '@/lib/attachmentTypes';

export type SubReplyItem = {
  id: number;
  authorName: string;
  userId: number | null;
  replyToAuthor: string | null;
  body: string;
  createdAt: string;
};

type Props = {
  topicId: number;
  topicAuthor: string;
  replyId: number;
  floor: number;
  authorName: string;
  authorIsUser: boolean;
  authorIsOwner: boolean;
  body: string;
  attachments?: AttachmentView[];
  createdAtIso: string;
  createdAtText: string;
  edited: boolean;
  isAdmin: boolean;
  canReply: boolean;
  readOnly?: boolean;
  currentUsername: string | null;
  currentUserId: number | null;
  likeCount: number;
  liked: boolean;
  canLike: boolean;
  initialChildren: SubReplyItem[];
  totalChildren: number;
};

const SUB_PAGE_SIZE = 10;

export default function FloorReplies(props: Props) {
  const router = useRouter();
  const [items, setItems] = useState<SubReplyItem[]>(props.initialChildren);
  const [total, setTotal] = useState<number>(props.totalChildren);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(Math.max(1, Math.ceil(props.totalChildren / SUB_PAGE_SIZE)));
  const [loadingPage, setLoadingPage] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [replyToAuthor, setReplyToAuthor] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [draft, setDraft, { restored: draftRestored, clear: clearSubDraft }] = useDraft(`sub:${props.replyId}`, '', {
    validate: isStringDraft,
    isBlank: (s) => !s.trim(),
  });
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const startedAt = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const capRef = useRef<CapModalHandle | null>(null);
  const isUser = !!props.currentUsername;

  useEffect(() => {
    setItems(props.initialChildren);
    setTotal(props.totalChildren);
    setTotalPages(Math.max(1, Math.ceil(props.totalChildren / SUB_PAGE_SIZE)));
  }, [props.initialChildren, props.totalChildren]);

  useEffect(() => {
    const saved = localStorage.getItem('luntan:username');
    if (saved) setUsername(saved);
  }, []);

  async function loadPage(targetPage: number) {
    setLoadingPage(true);
    setError('');
    try {
      const res = await fetch(`/api/replies/${props.replyId}/children?page=${targetPage}&limit=${SUB_PAGE_SIZE}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '加载回复失败');
        return;
      }
      setItems(data.items);
      setTotal(data.total);
      setPage(data.page);
      setTotalPages(data.totalPages);
      setExpanded(true);
    } catch {
      setError('网络错误，加载失败');
    } finally {
      setLoadingPage(false);
    }
  }

  function openEditor(targetAuthor: string | null) {
    const saved = localStorage.getItem('luntan:username');
    if (saved && !username) setUsername(saved);
    setReplyToAuthor(targetAuthor);
    setError('');
    setNotice('');
    setEditorOpen(true);
    startedAt.current = Date.now();
    setTimeout(() => inputRef.current?.focus(), 20);
  }

  async function doSubmit() {
    if (submitting) return;
    if (!isUser && !username.trim()) {
      setError('请先填写用户名');
      return;
    }
    if (!draft.trim()) {
      setError('请填写回复内容');
      return;
    }
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      const capToken = await capRef.current?.ask();
      if (!capToken) return;
      const res = await fetch(`/api/topics/${props.topicId}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parentId: props.replyId,
          replyToAuthor,
          authorName: username,
          body: draft,
          hp,
          elapsedMs: Date.now() - startedAt.current,
          capToken,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '回复失败，请稍后再试');
        return;
      }
      if (!isUser) {
        localStorage.setItem('luntan:username', username.trim());
        localStorage.setItem(`luntan:edit:reply:${data.id}`, data.editToken);
      }
      clearSubDraft();

      if (data.pending) {
        setNotice('回复含敏感词，已提交管理员审核，通过后显示。');
        setEditorOpen(false);
        return;
      }

      const nextTotal = Number(data.subCount) || total + 1;
      const lastPage = Math.max(1, Math.ceil(nextTotal / SUB_PAGE_SIZE));
      setEditorOpen(false);
      await loadPage(lastPage);
      router.refresh();
    } catch {
      setError('网络错误，请检查连接后重试');
    } finally {
      setSubmitting(false);
    }
  }

  function onFormSubmit(e: FormEvent) {
    e.preventDefault();
    void doSubmit();
  }

  function onInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void doSubmit();
    } else if (e.key === 'Escape') {
      setEditorOpen(false);
      setError('');
    }
  }

  function canDeleteSub(c: SubReplyItem): boolean {
    if (props.isAdmin) return true;
    return props.currentUserId !== null && c.userId !== null && c.userId === props.currentUserId;
  }

  async function onDeleteSub(subId: number) {
    if (deletingId !== null) return;
    if (!window.confirm('确定删除这条楼中楼回复吗？')) return;
    setDeletingId(subId);
    try {
      const res = await fetch(`/api/replies/${subId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '删除失败');
        return;
      }
      const nextTotal = Math.max(0, total - 1);
      if (nextTotal === 0) {
        setItems([]);
        setTotal(0);
        setExpanded(false);
      } else if (expanded) {
        await loadPage(Math.min(page, Math.max(1, Math.ceil(nextTotal / SUB_PAGE_SIZE))));
      } else {
        setItems((prev) => prev.filter((item) => item.id !== subId));
        setTotal(nextTotal);
      }
      router.refresh();
    } catch {
      setError('网络错误，删除失败');
    } finally {
      setDeletingId(null);
    }
  }

  function renderPageNumbers(): (number | 'ellipsis')[] {
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const list: (number | 'ellipsis')[] = [1];
    if (page > 3) list.push('ellipsis');
    const start = Math.max(2, page - 1);
    const end = Math.min(totalPages - 1, page + 1);
    for (let i = start; i <= end; i++) list.push(i);
    if (page < totalPages - 2) list.push('ellipsis');
    list.push(totalPages);
    return list;
  }

  const showSubWrap = total > 0 || editorOpen || !!notice;

  return (
    <>
      <div className="tb-tail">
        {props.canReply && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => openEditor(null)}
            title={total > 0 ? `回复（${total}）` : '回复'}
            aria-label="回复"
          >
            <IconReply />
          </button>
        )}
        <LikeButton
          targetType="reply"
          targetId={props.replyId}
          initialLiked={props.liked}
          initialCount={props.likeCount}
          canLike={props.canLike}
        />
        <ReplyActions
          replyId={props.replyId}
          body={props.body}
          attachments={props.attachments ?? []}
          createdAt={props.createdAtIso}
          isAdmin={props.isAdmin}
          isOwner={props.authorIsOwner}
          readOnly={props.readOnly}
        />
        <div className="tb-tail-meta mono">
          <span>{props.floor}楼</span>
          <span>·</span>
          <span>{props.createdAtText}</span>
          {props.edited && <span className="edited-mark">（已编辑）</span>}
        </div>
      </div>

      {showSubWrap && (
        <div className="sub-wrap">
          {items.length > 0 && (
            <div className="sub-list">
              {items.map((c) => {
                const isOp = c.authorName === props.topicAuthor;
                return (
                  <div key={c.id} id={`reply-${c.id}`} className="sub-item">
                    {c.userId !== null ? (
                      <Link
                        href={`/u/${encodeURIComponent(c.authorName)}`}
                        className="author-link"
                        title={`查看 ${c.authorName} 的主页`}
                      >
                        <AuthorAvatar
                          name={c.authorName}
                          isUser
                          className={`sub-avatar${isOp ? ' is-op' : ''}`}
                        />
                      </Link>
                    ) : (
                      <AuthorAvatar
                        name={c.authorName}
                        isUser={false}
                        className={`sub-avatar${isOp ? ' is-op' : ''}`}
                      />
                    )}
                    <div className="sub-main">
                      <div className="sub-line">
                        {c.userId !== null ? (
                          <Link
                            href={`/u/${encodeURIComponent(c.authorName)}`}
                            className="sub-author author-link"
                            title={`查看 ${c.authorName} 的主页`}
                          >
                            {c.authorName}
                          </Link>
                        ) : (
                          <span className="sub-author">{c.authorName}</span>
                        )}
                        {isOp && <span className="badge badge-op sub-op-badge">楼主</span>}
                        {c.replyToAuthor && <span className="sub-reply-to">回复 @{c.replyToAuthor}</span>}
                        <span className="sub-body-text">
                          ：<RichText text={c.body} />
                        </span>
                      </div>
                      <div className="sub-meta">
                        <span className="mono">{formatTime(c.createdAt)}</span>
                        {props.canReply && (
                          <button
                            type="button"
                            className="btn btn-ghost sub-meta-btn"
                            onClick={() => openEditor(c.authorName)}
                          >
                            <IconReply /> 回复
                          </button>
                        )}
                        {canDeleteSub(c) && (
                          <button
                            type="button"
                            className="btn btn-ghost sub-meta-btn"
                            disabled={deletingId === c.id}
                            onClick={() => void onDeleteSub(c.id)}
                          >
                            {deletingId === c.id ? '删除中…' : <><IconTrash /> 删除</>}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!expanded && total > items.length && (
            <div className="sub-more">
              共 {total} 条回复，
              <button
                type="button"
                className="sub-more-btn"
                disabled={loadingPage}
                onClick={() => void loadPage(1)}
              >
                {loadingPage ? '加载中…' : '点击查看'}
              </button>
            </div>
          )}

          {expanded && total > 3 && (
            <div className="sub-pager">
              {totalPages > 1 && (
                <div className="sub-pager-nums mono">
                  <button
                    type="button"
                    className="sub-page-btn"
                    disabled={loadingPage || page <= 1}
                    onClick={() => void loadPage(page - 1)}
                  >
                    上一页
                  </button>
                  {renderPageNumbers().map((p, i) =>
                    p === 'ellipsis' ? (
                      <span key={`e-${i}`} className="sub-page-ellipsis">
                        …
                      </span>
                    ) : (
                      <button
                        key={p}
                        type="button"
                        className={`sub-page-btn${p === page ? ' is-current' : ''}`}
                        disabled={loadingPage}
                        onClick={() => void loadPage(p)}
                      >
                        {p}
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    className="sub-page-btn"
                    disabled={loadingPage || page >= totalPages}
                    onClick={() => void loadPage(page + 1)}
                  >
                    下一页
                  </button>
                </div>
              )}
              <button
                type="button"
                className="sub-more-btn"
                onClick={() => {
                  setExpanded(false);
                  setPage(1);
                  setItems(props.initialChildren);
                }}
              >
                收起回复
              </button>
            </div>
          )}

          {notice && <p className="notice notice-warn sub-notice">{notice}</p>}

          {editorOpen && (
            <form className="sub-editor" onSubmit={onFormSubmit}>
              {draftRestored && <DraftNote onClear={clearSubDraft} />}
              <div className="sub-editor-row">
                {isUser ? (
                  <span className="auth-identity sub-user-input">
                    <AuthorAvatar name={props.currentUsername ?? ''} isUser className="avatar-xs" />
                    <span>{props.currentUsername}</span>
                  </span>
                ) : (
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    maxLength={20}
                    placeholder="用户名"
                    aria-label="用户名"
                    autoComplete="off"
                    className="sub-user-input"
                    required
                  />
                )}
                <input
                  ref={inputRef}
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={onInputKeyDown}
                  maxLength={5000}
                  placeholder={
                    replyToAuthor
                      ? `回复 @${replyToAuthor}…（Ctrl+Enter 发送）`
                      : `回复 ${props.floor}楼 ${props.authorName}…（Ctrl+Enter 发送）`
                  }
                  aria-label="回复内容"
                  className="sub-text-input"
                  required
                />
                <EmojiPicker
                  placement="up"
                  align="right"
                  onPick={(emoji) => insertEmojiAtCursor(inputRef.current, emoji, draft, setDraft)}
                />
                <button type="submit" className="btn btn-primary btn-small" disabled={submitting}>
                  {submitting ? '发送中…' : '回复'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={submitting}
                  onClick={() => {
                    setEditorOpen(false);
                    setError('');
                  }}
                >
                  取消
                </button>
              </div>
              <div className="hp-field" aria-hidden="true">
                <input
                  type="text"
                  name="website"
                  value={hp}
                  onChange={(e) => setHp(e.target.value)}
                  tabIndex={-1}
                  autoComplete="off"
                />
              </div>
              {error && <p className="form-error">{error}</p>}
              <CapModal ref={capRef} />
            </form>
          )}
        </div>
      )}
    </>
  );
}
