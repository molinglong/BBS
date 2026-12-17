import Link from 'next/link';
import { splitMentions } from '@/lib/mentions';

export default function RichText({ text }: { text: string }) {
  const parts = splitMentions(text);
  if (parts.length === 1 && !parts[0].mention) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        p.mention ? (
          <Link
            key={i}
            href={`/u/${encodeURIComponent(p.mention)}`}
            className="mention-link"
            title={`查看 ${p.mention} 的主页`}
          >
            {p.text}
          </Link>
        ) : (
          <span key={i}>{p.text}</span>
        )
      )}
    </>
  );
}
