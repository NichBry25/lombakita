"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useWords } from "@/components/language/use-words";
import { Icon } from "@/components/ui";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";

type WinnerTeamMembersProps = {
  teamName: string;
  memberNames: string[];
};

// A mouse opens the list by hovering the root. A tap, Enter and Space all arrive as a click and pin
// it open. The list stays in the markup while closed, hidden through the hidden attribute.
export function WinnerTeamMembers({ teamName, memberNames }: WinnerTeamMembersProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const words = useWords(COMPETITION_PAGE_WORDS);
  const isOpen = hovered || pinned;

  useEffect(() => {
    if (!pinned) return;
    const unpinOnPressOutside = (event: globalThis.PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPinned(false);
      }
    };
    document.addEventListener("pointerdown", unpinOnPressOutside);
    return () => document.removeEventListener("pointerdown", unpinOnPressOutside);
  }, [pinned]);

  const hoverOnMousePointer = (event: PointerEvent) => {
    if (event.pointerType === "mouse") setHovered(true);
  };

  const unhoverOnMousePointer = (event: PointerEvent) => {
    if (event.pointerType === "mouse") setHovered(false);
  };

  const closeAndFocusButton = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    setHovered(false);
    setPinned(false);
    buttonRef.current?.focus();
  };

  return (
    <span
      className="winner-members"
      ref={rootRef}
      onPointerEnter={hoverOnMousePointer}
      onPointerLeave={unhoverOnMousePointer}
      onKeyDown={closeAndFocusButton}
    >
      <button
        type="button"
        className="ui-table-link"
        ref={buttonRef}
        aria-expanded={isOpen}
        aria-controls={listId}
        onClick={() => setPinned((wasPinned) => !wasPinned)}
      >
        <span>{teamName}</span>
        <Icon name="chevron-down" size="sm" className="ui-table-chevron" />
      </button>
      <ul
        id={listId}
        className="winner-members-list"
        aria-label={words.winnerTeamName(teamName)}
        hidden={!isOpen}
      >
        {memberNames.map((memberName, index) => (
          <li key={index}>{memberName}</li>
        ))}
      </ul>
    </span>
  );
}
