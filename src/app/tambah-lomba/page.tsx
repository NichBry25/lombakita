import type { Metadata } from "next";
import Link from "next/link";
import { ButtonLink, Icon, PageHeader } from "@/components/ui";
import { isSelfServiceRole } from "@/lib/access/roles";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { HEADER_WORDS } from "@/lib/language/words/header-words";
import { INFO_PAGE_WORDS } from "@/lib/language/words/info-page-words";
import { PAGE_TITLE_WORDS } from "@/lib/language/words/page-title-words";
import { getCurrentSession } from "@/server/auth/session";
import { readRequestLanguage } from "@/server/language/request-language";

export async function generateMetadata(): Promise<Metadata> {
  const language = await readRequestLanguage();
  return { title: wordsIn(PAGE_TITLE_WORDS, language).addCompetitionTitle };
}

// Each choice is one panel, and the whole panel is the link. Kelola is the filled one because it
// is the main way to add a competition. A staff account hosts nothing and keeps its reposts under
// /admin, so it sees neither Kelola nor the link to its own reposts.
export default async function AddCompetitionPage() {
  const session = await getCurrentSession();
  const isStaffAccount = session?.user !== undefined && !isSelfServiceRole(session.user.role);
  const language = await readRequestLanguage();
  const words = wordsIn(INFO_PAGE_WORDS, language).addCompetition;
  const headerWords = wordsIn(HEADER_WORDS, language);

  return (
    <main className="page-shell app-page add-competition-page">
      <PageHeader
        title={words.title}
        backHref={addressInLanguage(language, "/competitions")}
        backName={headerWords.exploreLink}
        language={language}
      />

      <div className="add-competition-choices">
        <Link
          href="/repost/baru"
          className="add-competition-choice"
          aria-labelledby="showcase-choice-heading"
          aria-describedby="showcase-choice-line"
        >
          <span className="add-competition-choice-top">
            <Icon name="repeat" className="add-competition-choice-icon" aria-hidden="true" />
            <span className="add-competition-choice-arrow" aria-hidden="true">
              <Icon name="arrow-right" size="sm" />
            </span>
          </span>
          <h2 id="showcase-choice-heading">{words.repostHeading}</h2>
          <p id="showcase-choice-line">{words.repostLine}</p>
        </Link>
        {isStaffAccount ? null : <OwnRepostsLink language={language} />}
        {isStaffAccount ? null : <ManageChoice language={language} />}
      </div>
    </main>
  );
}

function OwnRepostsLink({ language }: { language: AppLanguage }) {
  const words = wordsIn(INFO_PAGE_WORDS, language).addCompetition;

  return (
    <div className="add-competition-own-reposts">
      <ButtonLink href="/repost" variant="link" size="sm">
        {words.ownRepostsLink}
      </ButtonLink>
    </div>
  );
}

function ManageChoice({ language }: { language: AppLanguage }) {
  const words = wordsIn(INFO_PAGE_WORDS, language).addCompetition;

  return (
    <Link
      href="/recruiter-dashboard"
      className="add-competition-choice"
      data-tone="action"
      aria-labelledby="manage-choice-heading"
      aria-describedby="manage-choice-line"
    >
      <span className="add-competition-choice-top">
        <span className="add-competition-choice-logo" role="img" aria-label="Lombakita" />
        <span className="add-competition-choice-arrow" aria-hidden="true">
          <Icon name="arrow-right" size="sm" />
        </span>
      </span>
      <h2 id="manage-choice-heading">{words.manageHeading}</h2>
      <p id="manage-choice-line">{words.manageLine}</p>
    </Link>
  );
}
