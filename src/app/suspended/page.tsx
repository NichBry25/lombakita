import { ButtonLink, Card } from "@/components/ui";
import { COMPANY } from "@/config/company";
import { wordsIn } from "@/lib/language/words";
import { INFO_PAGE_WORDS } from "@/lib/language/words/info-page-words";
import { readRequestLanguage } from "@/server/language/request-language";

const SUPPORT_EMAIL = COMPANY.supportEmail;

export default async function SuspendedPage() {
  const language = await readRequestLanguage();
  const words = wordsIn(INFO_PAGE_WORDS, language).suspended;

  return (
    <main>
      <div className="page-shell suspension-content">
        <div className="suspension-notice">
          <span className="suspension-mark" aria-hidden="true">
            !
          </span>
          <h1>{words.heading}</h1>
        </div>

        <Card as="section" className="stack-md">
          <div className="stack-sm">
            <h2 className="suspension-card-title">{words.supportHeading}</h2>
            <p className="muted-copy">{words.supportLead}</p>
            <a className="support-email data-text" href={`mailto:${SUPPORT_EMAIL}`}>
              {SUPPORT_EMAIL}
            </a>
          </div>
          <div className="stack-sm">
            <h2 className="suspension-card-title">{words.appealHeading}</h2>
            <ol className="appeal-steps">
              <li>{words.sendEmailStep}</li>
              <li>{words.explainObjectionStep}</li>
              <li>{words.awaitReviewStep}</li>
            </ol>
          </div>
          <ButtonLink href="/" variant="outline">
            {words.backButton}
          </ButtonLink>
        </Card>
      </div>
    </main>
  );
}
