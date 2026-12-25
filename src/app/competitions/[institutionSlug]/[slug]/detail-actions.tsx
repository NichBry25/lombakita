"use client";

import { useState } from "react";
import { useWords } from "@/components/language/use-words";
import { Button, Icon, MenuButton, type MenuButtonItem } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { COMPETITION_ACTION_WORDS } from "@/lib/language/words/competition-action-words";

type Props = {
  competitionId: string;
  title: string;
  eventStartAt: string | null;
  eventEndAt: string | null;
  description: string;
};

// ICS text values escape backslash, semicolon, comma, and newline (RFC 5545 §3.3.11).
const escapeIcsText = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// Basic UTC form: YYYYMMDDTHHMMSSZ.
const toIcsUtc = (iso: string): string =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");

const buildIcs = ({
  competitionId,
  title,
  eventStartAt,
  eventEndAt,
  description,
}: Props): string => {
  const start = eventStartAt as string; // caller renders the button only when start is present
  const end = eventEndAt ?? eventStartAt ?? start;
  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Lombakita//Kompetisi//ID",
    "BEGIN:VEVENT",
    `UID:${competitionId}@lombakita`,
    `DTSTAMP:${stamp}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    description ? `DESCRIPTION:${escapeIcsText(description)}` : null,
    "END:VEVENT",
    "END:VCALENDAR",
  ].filter((line): line is string => line !== null);
  return lines.join("\r\n");
};

// The file takes the competition's name, so it reads as that event in the Downloads folder.
const calendarFileNameOf = (title: string, untitledName: string): string => {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || untitledName}.ics`;
};

function downloadCalendarFile(props: Props, untitledName: string) {
  const ics = buildIcs(props);
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = calendarFileNameOf(props.title, untitledName);
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

// Google Calendar's own add-event page with the competition filled in.
const googleCalendarUrlOf = ({ title, eventStartAt, eventEndAt, description }: Props): string => {
  const start = eventStartAt as string; // the menu is offered only when start is present
  const end = eventEndAt ?? start;
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    dates: `${toIcsUtc(start)}/${toIcsUtc(end)}`,
    details: description,
  });
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
};

function openGoogleCalendar(props: Props) {
  window.open(googleCalendarUrlOf(props), "_blank", "noopener,noreferrer");
}

const calendarMenuItemsOf = (
  props: Props,
  untitledName: string,
  onAdded: () => void,
): MenuButtonItem[] => [
  {
    key: "google",
    label: "Google Calendar",
    onSelect: () => {
      openGoogleCalendar(props);
      onAdded();
    },
  },
  {
    key: "ics",
    label: "Apple / Outlook (.ics)",
    onSelect: () => {
      downloadCalendarFile(props, untitledName);
      onAdded();
    },
  },
];

export type CalendarEventProps = Props;

// The full-width calendar action that stands in for the disabled "Belum dibuka" button. It opens
// the choice of calendar.
export function AddToCalendarButton(props: Props) {
  const words = useWords(COMPETITION_ACTION_WORDS).share;

  return (
    <MenuButton
      label={words.addToCalendar}
      icon="calendar"
      items={calendarMenuItemsOf(props, words.untitledCalendarFileName, () => {})}
      textTrigger={{ text: words.addToCalendar, variant: "outline", size: "lg", fullWidth: true }}
    />
  );
}

export function DetailActions({ withCalendar, ...props }: Props & { withCalendar: boolean }) {
  const { addToast } = useToast();
  const words = useWords(COMPETITION_ACTION_WORDS).share;
  const { title, eventStartAt } = props;

  const handleShare = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, url });
        return;
      } catch {
        // User dismissed the share sheet, or share failed — fall through to copy.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      addToast({ type: "success", message: words.linkCopied });
    } catch {
      addToast({ type: "error", message: words.linkCopyFailed });
    }
  };

  // After a calendar is chosen the cell shrinks to a tick. A press offers the choice again.
  const [isInCalendar, setIsInCalendar] = useState(false);
  const calendarItems = calendarMenuItemsOf(props, words.untitledCalendarFileName, () =>
    setIsInCalendar(true),
  );

  // A fragment: the caller lays these out in one row with its own report control.
  return (
    <>
      <Button
        type="button"
        variant="link"
        size="sm"
        leadingIcon={<Icon name="link" size="sm" />}
        onClick={handleShare}
      >
        {words.shareAction}
      </Button>
      {withCalendar && eventStartAt ? (
        <MenuButton
          label={isInCalendar ? words.addedToCalendar : words.addToCalendar}
          icon={isInCalendar ? "check" : "calendar"}
          items={calendarItems}
          textTrigger={{ text: isInCalendar ? "" : words.calendar, variant: "link", size: "sm" }}
        />
      ) : null}
    </>
  );
}
