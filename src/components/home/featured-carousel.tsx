"use client";

import { useRef } from "react";
import { ButtonLink, Icon, IconButton, useSideScrollEdges } from "@/components/ui";
import {
  CompetitionCard,
  type CompetitionCardItem,
} from "@/components/competitions/competition-card";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { HOME_WORDS } from "@/lib/language/words/home-words";

// Featured competitions carousel with side-flanking prev/next controls.
export function FeaturedCarousel({ items }: { items: CompetitionCardItem[] }) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const { atStart, atEnd, fitsWithoutScrolling } = useSideScrollEdges(viewportRef);
  const language = useLanguage();
  const words = useWords(HOME_WORDS);

  const scrollByStep = (direction: 1 | -1) => {
    const el = viewportRef.current;
    if (!el) return;
    const slides = el.querySelectorAll<HTMLElement>(".featured-carousel-slide");
    const first = slides[0];
    const second = slides[1];
    const step =
      first && second
        ? second.offsetLeft - first.offsetLeft
        : (first?.offsetWidth ?? el.clientWidth);
    el.scrollBy({ left: step * direction, behavior: "smooth" });
  };

  return (
    <>
      <header className="stack-xs">
        <div className="home-section-header featured-section-header">
          <h2 className="section-title">{words.featuredHeading}</h2>
          <ButtonLink
            href={addressInLanguage(language, "/competitions")}
            variant="link"
            size="sm"
            className="featured-view-all"
            aria-label={words.allCompetitionsName}
          >
            <span className="featured-view-all-text">{words.allCompetitionsText}</span>
            <span className="featured-view-all-arrow">
              <Icon name="arrow-right" size="sm" />
            </span>
          </ButtonLink>
        </div>
      </header>

      <div
        className="featured-carousel-wrap"
        data-has-arrows={fitsWithoutScrolling ? undefined : "true"}
      >
        {fitsWithoutScrolling ? null : (
          <IconButton
            icon="arrow-left"
            variant="outline"
            label={words.previousCompetitionButton}
            className="featured-nav-btn"
            data-direction="prev"
            onClick={() => scrollByStep(-1)}
            disabled={atStart}
          />
        )}

        <div className="featured-carousel" ref={viewportRef}>
          {items.map((competition) => (
            <div className="featured-carousel-slide" key={competition.id}>
              <CompetitionCard competition={competition} />
            </div>
          ))}
        </div>

        {fitsWithoutScrolling ? null : (
          <IconButton
            icon="arrow-right"
            variant="outline"
            label={words.nextCompetitionButton}
            className="featured-nav-btn"
            data-direction="next"
            onClick={() => scrollByStep(1)}
            disabled={atEnd}
          />
        )}
      </div>
    </>
  );
}
