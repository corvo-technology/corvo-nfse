// components/docs/inline-text.tsx
import Link from "next/link";

const CODE_CLASS =
  "rounded bg-surface px-1 py-0.5 font-mono text-[0.85em] text-accent";

/** Code spans and links to this site's own pages (`[label](/path)`). */
const INLINE = /(`[^`]+`|\[[^\]]+\]\(\/[^)\s]*\))/g;
const LINK = /^\[([^\]]+)\]\((\/[^)\s]*)\)$/;

function renderParts(body: string) {
  return body.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    const link = LINK.exec(part);
    if (link)
      return (
        <Link key={i} href={link[2]} className="text-accent underline underline-offset-2">
          {link[1]}
        </Link>
      );
    return (
      <code key={i} className={CODE_CLASS}>
        {part.slice(1, -1)}
      </code>
    );
  });
}

export function InlineText({ body }: { body: string }) {
  return <>{renderParts(body)}</>;
}

export { renderParts as renderInlineParts };
