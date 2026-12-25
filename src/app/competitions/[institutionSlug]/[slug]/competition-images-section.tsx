import type { ReactNode } from "react";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import type { CompetitionImageView } from "@/server/competitions/competition-image-service";

// The posters of a competition, the first large and the rest in a grid. A poster whose address
// could not be signed is left out. What shows when none can be shown is the caller's to say.
export function ImagesSection({
  images,
  title,
  language,
  whenNoneShown = null,
}: {
  images: CompetitionImageView[];
  title: string;
  language: AppLanguage;
  whenNoneShown?: ReactNode;
}) {
  const words = wordsIn(COMPETITION_PAGE_WORDS, language);
  const shown = images.flatMap((image) =>
    image.previewUrl ? [{ id: image.id, url: image.previewUrl, number: image.position + 1 }] : [],
  );
  if (shown.length === 0) return whenNoneShown;
  const [first, ...rest] = shown;
  return (
    <section className="stack-md">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={first!.url} alt={words.poster.name(title, first!.number)} />
      {rest.length > 0 ? (
        <div className="competition-grid">
          {rest.map((image) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={image.id} src={image.url} alt={words.poster.name(title, image.number)} />
          ))}
        </div>
      ) : null}
    </section>
  );
}
