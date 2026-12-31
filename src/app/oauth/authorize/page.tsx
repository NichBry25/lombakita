import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthPageFrame } from "@/components/auth/auth-page-frame";
import { ButtonLink, Feedback, Icon } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { NON_INDEXABLE_ROBOTS } from "@/config/indexable-routes";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { CONNECTED_APP_WORDS } from "@/lib/language/words/connected-app-words";
import { assertAuthenticatedSession } from "@/server/auth/access-core";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import {
  type AuthorizeRequest,
  type ConnectedAppScope,
  buildReturnAddress,
  logRefusedAuthorizeAddress,
  readAuthorizeRequest,
  searchParamsOf,
} from "@/server/connected-apps/connected-app-authorize-request";
import { readConnectionEndedByReuse } from "@/server/connected-apps/connected-app-list-service";
import { isConnectableRole } from "@/server/connected-apps/connected-app-live-check";
import { listShowableScopes } from "@/server/connected-apps/connected-app-scope-choice";
import { readRequestLanguage } from "@/server/language/request-language";
import { ConsentForm, SwitchAccountButton, SwitchAccountLine } from "./consent-form";

type AuthorizePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const readFromQuery = async (searchParams: AuthorizePageProps["searchParams"]) => {
  const query = await searchParams;
  return readAuthorizeRequest(searchParamsOf(query));
};

export async function generateMetadata({ searchParams }: AuthorizePageProps): Promise<Metadata> {
  const language = await readRequestLanguage();
  const words = wordsIn(CONNECTED_APP_WORDS, language);
  const reading = await readFromQuery(searchParams);
  const isRefusedAddress = reading.status === "refused_address";
  return {
    title: isRefusedAddress ? words.refusedAddress.heading : words.consent.heading,
    robots: NON_INDEXABLE_ROBOTS,
    // The address of this page holds the app's state and challenge.
    referrer: "no-referrer",
  };
}

function RefusedAddressNotice({ language }: { language: AppLanguage }) {
  const words = wordsIn(CONNECTED_APP_WORDS, language).refusedAddress;
  return (
    <AuthPageFrame>
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" data-tone="error" aria-hidden="true">
          !
        </span>
        <div className="stack-xs">
          <h1>{words.heading}</h1>
          <p>{words.text}</p>
        </div>
      </div>
    </AuthPageFrame>
  );
}

function StaffAccountNotice(props: { language: AppLanguage; consentPath: string }) {
  const words = wordsIn(CONNECTED_APP_WORDS, props.language);
  return (
    <AuthPageFrame>
      <div className="auth-state auth-state-centered stack-md">
        <span className="auth-state-icon" aria-hidden="true">
          <Icon name="info" size="lg" />
        </span>
        <h1>{words.staffText}</h1>
        <SwitchAccountButton consentPath={props.consentPath} />
      </div>
    </AuthPageFrame>
  );
}

type ConsentLimitsProps = { language: AppLanguage; scopes: readonly ConnectedAppScope[] };

// What stays out of Claude's reach on the competitions that the offered permissions open.
const competitionLimitsOf = ({ language, scopes }: ConsentLimitsProps): string[] => {
  const words = wordsIn(CONNECTED_APP_WORDS, language).consent;
  if (scopes.includes("competitions_draft")) return [words.cannotPublishCompetitions];
  if (scopes.includes("competitions_view")) return [words.cannotChangeCompetitions];
  return [];
};

function ConsentLimits({ language, scopes }: ConsentLimitsProps) {
  const words = wordsIn(CONNECTED_APP_WORDS, language).consent;
  const offersCompetitions = scopes.includes("competitions_view");
  const offersCandidateView = scopes.includes("candidate_view");
  const candidateLimits = offersCandidateView ? [words.cannotActForCandidate] : [];
  const limits = [
    ...words.cannotDo,
    ...competitionLimitsOf({ language, scopes }),
    ...candidateLimits,
  ];

  return (
    <>
      <section className="stack-xs">
        <h2 className="consent-list-heading">{words.cannotHeading}</h2>
        <ul className="consent-list">
          {limits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      </section>
      {offersCompetitions ? <p className="consent-note">{words.ownersSeeConnection}</p> : null}
      {offersCandidateView ? <p className="consent-note">{words.candidateDataNote}</p> : null}
      <p className="consent-note">
        {words.processedLine}{" "}
        <Link href="/kebijakan-privasi" className="consent-link">
          {words.privacyLink}
        </Link>
      </p>
    </>
  );
}

// An app that asks only for what an account without an institution cannot give.
function NoInstitutionAnswer(props: {
  language: AppLanguage;
  consentPath: string;
  declineAddress: string;
}) {
  const words = wordsIn(CONNECTED_APP_WORDS, props.language).consent;

  return (
    <div className="stack-sm">
      <p className="consent-note" data-align="center">
        {words.noPermissionForAccount}
      </p>
      <div className="auth-form-actions" data-layout="together">
        <ButtonLink href={props.declineAddress} variant="outline">
          {words.backToClaudeButton}
        </ButtonLink>
      </div>
      <SwitchAccountLine consentPath={props.consentPath} />
    </div>
  );
}

type ConsentScreenProps = {
  language: AppLanguage;
  request: AuthorizeRequest;
  scopes: readonly ConnectedAppScope[];
  email: string;
  userId: string;
  // When we ended the last connection of this app, or null when there is nothing to say.
  endedByReuseAt: Date | null;
};

function ConsentScreen(props: ConsentScreenProps) {
  const { language, request, scopes, email, userId, endedByReuseAt } = props;
  const words = wordsIn(CONNECTED_APP_WORDS, language);
  const declineAddress = buildReturnAddress(
    request.client,
    { error: "access_denied" },
    request.state,
  );

  return (
    <AuthPageFrame>
      <div className="stack-md">
        <header className="auth-entry-header" data-align="center">
          <h1>{words.consent.heading}</h1>
          <p className="consent-account">
            {words.consent.accessLine.beforeEmail}
            <span className="auth-email-emphasis">{email}</span>
            {words.consent.accessLine.afterEmail}
          </p>
        </header>

        {endedByReuseAt === null ? null : (
          <Feedback tone="warning">
            {words.consent.endedByReuse.beforeDate}
            <LocalDate value={endedByReuseAt} format="shortDate" />
            {words.consent.endedByReuse.afterDate}
          </Feedback>
        )}

        {scopes.length === 0 ? (
          <NoInstitutionAnswer
            language={language}
            consentPath={request.path}
            declineAddress={declineAddress}
          />
        ) : (
          <ConsentForm
            query={request.query}
            consentPath={request.path}
            declineAddress={declineAddress}
            expectedUserId={userId}
            scopes={scopes}
          >
            <ConsentLimits language={language} scopes={scopes} />
          </ConsentForm>
        )}
      </div>
    </AuthPageFrame>
  );
}

// The request is checked before sign-in, so that nobody signs up for a request that fails.
export default async function AuthorizePage({ searchParams }: AuthorizePageProps) {
  const reading = await readFromQuery(searchParams);
  const language = await readRequestLanguage();
  if (reading.status === "refused_address") {
    logRefusedAuthorizeAddress(reading);
    return <RefusedAddressNotice language={language} />;
  }
  if (reading.status === "refused") redirect(reading.returnAddress);

  const { request } = reading;
  const session = await requireActiveSessionPage({ callbackPath: request.path });
  // Throws, so that the failure page shows. An account that could not be read has no role here, and
  // signing in again would not give it one.
  if (session.user.accountStateUnavailable) assertAuthenticatedSession(session);
  const { id: userId, role, email, signedInAtMs } = session.user;
  // A grant holds the instant of the sign-in, so a session without one signs in again.
  if (!role || signedInAtMs === undefined) {
    redirect(`/auth/login?callbackUrl=${encodeURIComponent(request.path)}`);
  }
  if (!isConnectableRole(role)) {
    return <StaffAccountNotice language={language} consentPath={request.path} />;
  }

  const scopes = await listShowableScopes(userId, request.scopes);
  // The sentence names the Allow button, which stands only when there is a permission to give.
  const endedByReuseAt =
    scopes.length === 0 ? null : await readConnectionEndedByReuse(userId, request.client.clientId);
  return (
    <ConsentScreen
      language={language}
      request={request}
      scopes={scopes}
      email={email ?? ""}
      userId={userId}
      endedByReuseAt={endedByReuseAt}
    />
  );
}
