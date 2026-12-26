import type { ReactNode } from "react";
import { DEFAULT_APP_LANGUAGE, type AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { joinClassNames } from "./class-names";
import { ButtonLink, IconButtonLink } from "./button";
import { Icon, type IconName } from "./icon";

// A header holds one action. An icon action sits on the title line. A text action is a link on its
// own line at the end of the header. With phoneIcon, a phone shows the same link as an icon button
// on the title line and the text link is hidden there.
type PageHeaderAction =
  | { kind: "icon"; control: ReactNode }
  | { kind: "text"; href: string; label: string; icon: IconName; phoneIcon?: boolean };

type PageHeaderProps = {
  title: string;
  description?: string;
  backHref?: string;
  // The destination page's own title. Without it the arrow's name holds no destination.
  backName?: string;
  // The language of the back arrow's name. A server page hands the language of its request.
  language?: AppLanguage;
  // A status pill or a Label. It follows the title's last word and wraps with it.
  titleMark?: ReactNode;
  // A square before the title, such as the organiser's logo.
  titleLead?: ReactNode;
  action?: PageHeaderAction;
  className?: string;
};

export function getBackLabel(
  backName: string | undefined,
  language: AppLanguage = DEFAULT_APP_LANGUAGE,
): string {
  const words = wordsIn(UI_WORDS, language).backArrow;
  return backName ? words.nameWithPage(backName) : words.plainName;
}

function TitleWithMark({ title, mark }: { title: string; mark: ReactNode }) {
  if (!mark) {
    return title;
  }

  const lastSpaceIndex = title.lastIndexOf(" ");
  const leadingWords = title.slice(0, lastSpaceIndex + 1);
  const lastWord = title.slice(lastSpaceIndex + 1);

  return (
    <>
      {leadingWords}
      <span className="page-heading-last-word">
        {lastWord}
        <span className="page-heading-mark">{mark}</span>
      </span>
    </>
  );
}

export function PageHeader({
  title,
  description,
  backHref,
  backName,
  language = DEFAULT_APP_LANGUAGE,
  titleMark,
  titleLead,
  action,
  className,
}: PageHeaderProps) {
  return (
    <header className={joinClassNames("page-heading", className)}>
      {backHref ? (
        <IconButtonLink
          href={backHref}
          icon="arrow-left"
          variant="plain"
          size="back"
          label={getBackLabel(backName, language)}
        />
      ) : null}
      <div className="page-heading-title-row">
        {titleLead ? <div className="page-heading-lead">{titleLead}</div> : null}
        <h1>
          <TitleWithMark title={title} mark={titleMark} />
        </h1>
        {action?.kind === "icon" ? (
          <div className="page-heading-icon-action">{action.control}</div>
        ) : null}
        {action?.kind === "text" && action.phoneIcon ? (
          <div className="page-heading-icon-action page-heading-icon-action-phone">
            <IconButtonLink
              href={action.href}
              icon={action.icon}
              label={action.label}
              variant="fill"
              size="lg"
            />
          </div>
        ) : null}
      </div>
      {description ? <p className="page-heading-description">{description}</p> : null}
      {action?.kind === "text" ? (
        <div
          className={joinClassNames(
            "page-heading-text-action",
            action.phoneIcon && "page-heading-text-action-desktop",
          )}
        >
          <ButtonLink
            href={action.href}
            variant="link"
            leadingIcon={<Icon name={action.icon} size="sm" />}
          >
            {action.label}
          </ButtonLink>
        </div>
      ) : null}
    </header>
  );
}
