export const TOPIC_SORTS = [
  { key: 'active', label: '最新回复' },
  { key: 'new', label: '最新发布' },
  { key: 'replies', label: '回复最多' },
  { key: 'views', label: '浏览最多' },
] as const;

export type TopicSort = (typeof TOPIC_SORTS)[number]['key'];

export function parseTopicSort(v: string | string[] | undefined): TopicSort {
  const s = Array.isArray(v) ? v[0] : v;
  return TOPIC_SORTS.some((x) => x.key === s) ? (s as TopicSort) : 'active';
}

export function topicOrderBy(sort: TopicSort): string {
  switch (sort) {
    case 'new':
      return 't.is_pinned DESC, t.created_at DESC, t.id DESC';
    case 'replies':
      return 't.is_pinned DESC, t.reply_count DESC, t.last_reply_at DESC';
    case 'views':
      return 't.is_pinned DESC, t.view_count DESC, t.last_reply_at DESC';
    default:
      return 't.is_pinned DESC, t.last_reply_at DESC';
  }
}

export type ReplyOrder = 'asc' | 'desc';

export function parseReplyOrder(v: string | string[] | undefined): ReplyOrder {
  const s = Array.isArray(v) ? v[0] : v;
  return s === 'desc' ? 'desc' : 'asc';
}
