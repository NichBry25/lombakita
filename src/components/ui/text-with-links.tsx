import { splitLinks } from "@/lib/text/split-links";

/**
 * Text written by a user, with its http and https addresses as links that open in a new tab. It
 * renders text nodes only, so markup in the text shows as written.
 */
export function TextWithLinks({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {splitLinks(text).map((part, index) =>
        part.kind === "link" ? (
          // A character in front of the link must not turn its reading order around.
          <a
            key={index}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow ugc"
            dir="ltr"
          >
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}
