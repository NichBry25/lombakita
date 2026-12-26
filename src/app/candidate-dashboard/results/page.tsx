import { PagedList } from "@/components/dashboard/paged-list";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { registrationTabHrefOf } from "../registrations/[registrationId]/registration-tabs";
import { EmptyState, Icon, LinkCard, PageHeader } from "@/components/ui";
import { LocalDate } from "@/components/ui/local-date";
import { wordsIn } from "@/lib/language/words";
import { CANDIDATE_DASHBOARD_WORDS } from "@/lib/language/words/candidate-dashboard-words";
import { requireRolePage } from "@/server/auth/page-guard";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";
import { readRequestLanguage } from "@/server/language/request-language";
import { listCandidatePublishedResults } from "@/server/participants/result-service";

// Each institution's logo key becomes one signed address, shared by every row that shows it.
const resolveLogoUrls = async (keys: (string | null)[]): Promise<Map<string, string | null>> => {
  const uniqueKeys = [...new Set(keys.filter((key): key is string => key !== null))];
  const urls = await Promise.all(uniqueKeys.map((key) => resolveInstitutionMediaUrl(key)));
  return new Map(uniqueKeys.map((key, index) => [key, urls[index] ?? null]));
};

export default async function CandidateResultsPage() {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard/results",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });

  const language = await readRequestLanguage();
  const words = wordsIn(CANDIDATE_DASHBOARD_WORDS, language).results;
  const results = await listCandidatePublishedResults(session.user.id);
  const logoUrls = await resolveLogoUrls(results.map((result) => result.institutionLogoR2Key));

  return (
    <main className="page-shell app-page candidate-results-page">
      <PageHeader
        title={words.heading}
        backHref="/candidate-dashboard"
        backName={words.dashboardName}
        language={language}
      />

      {results.length === 0 ? (
        <EmptyState
          kind="nothing-yet"
          title={words.emptyTitle}
          description={words.emptyDescription}
        />
      ) : (
        <PagedList
          pagingLabel={words.pagingName}
          listClassName="record-list"
          items={results.map((result) => (
            <LinkCard
              key={result.registrationId}
              as="li"
              className="result-row"
              href={registrationTabHrefOf(result.registrationId, "hasil")}
              title={result.competitionTitle}
              leading={
                <InstitutionLogoTile
                  logoUrl={
                    result.institutionLogoR2Key === null
                      ? null
                      : (logoUrls.get(result.institutionLogoR2Key) ?? null)
                  }
                />
              }
              trailing={
                <span className="result-row-outcome">
                  <span className="result-row-icon" aria-hidden="true">
                    <Icon name="trophy" />
                  </span>
                  <span className="result-row-text">
                    <span className="record-meta">{words.resultLead}</span>
                    <span className="result-label">{result.resultLabel}</span>
                  </span>
                </span>
              }
            >
              <span className="record-meta data-text">
                <LocalDate value={result.publishedAt} format="shortDate" />
              </span>
            </LinkCard>
          ))}
        />
      )}
    </main>
  );
}
