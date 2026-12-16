const GHOST = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M5 20V11a7 7 0 0 1 14 0v9l-2.3-1.8L14.4 20l-2.4-1.8L9.6 20l-2.3-1.8L5 20Z" />
    <circle cx="9.4" cy="11" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="14.6" cy="11" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export default function AuthorAvatar({
  name,
  isUser,
  className = '',
}: {
  name: string;
  isUser: boolean;
  className?: string;
}) {
  const cls = `avatar ${isUser ? 'avatar-user' : 'avatar-guest'}${className ? ` ${className}` : ''}`;
  return (
    <span className={cls} title={isUser ? name : '游客'} aria-label={isUser ? name : '游客'}>
      {isUser ? [...name][0] ?? '?' : GHOST}
    </span>
  );
}
