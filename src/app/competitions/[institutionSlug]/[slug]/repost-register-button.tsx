"use client";

import { useWords } from "@/components/language/use-words";
import { Button, ButtonLink, Icon, TextWithLinks } from "@/components/ui";
import { useModal, type ModalAction } from "@/components/ui/primitives";
import { COMPETITION_REPOST_WORDS } from "@/lib/language/words/competition-repost-words";

const INSTAGRAM_HOST = "instagram.com";
const INSTAGRAM_POST_PATH_PARTS = new Set(["p", "reel", "reels"]);

// "main" is the button of the whole repost, "cabang" the one inside a cabang tab.
const LOOKS = {
  main: { variant: "primary", size: "lg", fullWidth: true },
  cabang: { variant: "outline", size: "md", fullWidth: false },
} as const;

// Lets the words take two lines where one does not fit.
const BUTTON_CLASS = "repost-register-button";

type RepostWords = (typeof COMPETITION_REPOST_WORDS)["id"];

const isInstagramPostLink = (link: string): boolean => {
  if (!URL.canParse(link)) return false;
  const { hostname, pathname } = new URL(link);
  const isInstagram = hostname === INSTAGRAM_HOST || hostname.endsWith(`.${INSTAGRAM_HOST}`);
  return isInstagram && pathname.split("/").some((part) => INSTAGRAM_POST_PATH_PARTS.has(part));
};

const howToRegisterActionsOf = (
  registrationUrl: string | null,
  words: RepostWords,
): ModalAction[] => {
  if (registrationUrl === null) return [{ label: words.closeHowToRegister, variant: "primary" }];
  const leaveLabel = isInstagramPostLink(registrationUrl)
    ? words.openPost
    : words.continueToRegistration;
  return [
    { label: words.cancelLeaving },
    { label: leaveLabel, variant: "primary", href: registrationUrl },
  ];
};

/**
 * The register button of a repost. With a text on how to register it opens a pop-up that shows the
 * text before the reader may leave for the link. With a link alone it leaves at once, in a new tab.
 */
export function RepostRegisterButton({
  registrationUrl,
  registrationInstructions,
  cabangName,
  look,
}: {
  registrationUrl: string | null;
  registrationInstructions: string | null;
  cabangName: string | null;
  look: keyof typeof LOOKS;
}) {
  const words = useWords(COMPETITION_REPOST_WORDS);
  const { openModal } = useModal();
  const { variant, size, fullWidth } = LOOKS[look];

  if (registrationInstructions !== null) {
    const openHowToRegister = () => {
      openModal({
        title: words.howToRegisterTitle(cabangName),
        body: <TextWithLinks className="repost-register-text" text={registrationInstructions} />,
        actions: howToRegisterActionsOf(registrationUrl, words),
      });
    };
    return (
      <Button
        variant={variant}
        size={size}
        fullWidth={fullWidth}
        className={BUTTON_CLASS}
        onClick={openHowToRegister}
      >
        {words.registerWithOrganizer}
      </Button>
    );
  }
  if (registrationUrl === null) return null;
  return (
    <ButtonLink
      href={registrationUrl}
      target="_blank"
      rel="noopener noreferrer"
      variant={variant}
      size={size}
      fullWidth={fullWidth}
      className={BUTTON_CLASS}
    >
      {words.registerWithOrganizer}
      <Icon name="arrow-right" size="sm" />
    </ButtonLink>
  );
}
