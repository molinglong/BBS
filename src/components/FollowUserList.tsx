import Link from 'next/link';
import AuthorAvatar from '@/components/AuthorAvatar';
import FollowButton from '@/components/FollowButton';

export type FollowUserRow = {
  id: number;
  username: string;
  mutual: boolean;
  viewerFollowing: boolean;
  viewerFollowsYou: boolean;
};

export default function FollowUserList({
  items,
  viewerId,
  emptyText,
}: {
  items: FollowUserRow[];
  viewerId: number | null;
  emptyText: string;
}) {
  if (items.length === 0) {
    return <div className="empty">{emptyText}</div>;
  }
  return (
    <ul className="follow-list">
      {items.map((u) => (
        <li key={u.id} className="follow-row">
          <Link href={`/u/${encodeURIComponent(u.username)}`} className="follow-user">
            <AuthorAvatar name={u.username} isUser className="avatar-sm" />
            <span className="follow-name">{u.username}</span>
            {u.mutual && <span className="badge badge-solid">互关</span>}
          </Link>
          <div className="follow-row-actions">
            {viewerId === u.id ? (
              <span className="hint">这是你</span>
            ) : viewerId !== null ? (
              <FollowButton
                username={u.username}
                initialFollowing={u.viewerFollowing}
                initialFollowsYou={u.viewerFollowsYou}
              />
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
