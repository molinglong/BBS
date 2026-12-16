export type FollowListVisibility = 'public' | 'users' | 'private';

export function normalizeFollowVisibility(v: string | null | undefined): FollowListVisibility {
  return v === 'users' || v === 'private' ? v : 'public';
}

export function canViewFollowLists(
  visibility: FollowListVisibility,
  viewerId: number | null,
  ownerId: number
): boolean {
  if (viewerId !== null && viewerId === ownerId) return true;
  if (visibility === 'public') return true;
  if (visibility === 'users') return viewerId !== null;
  return false;
}
