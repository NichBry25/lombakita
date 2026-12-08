import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { InstitutionLogoTile } from "@/components/institution/institution-logo-tile";
import { Icon, PageHeader } from "@/components/ui";
import { requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { competitionRegistrations, competitions, institutions } from "@/server/db/schema";
import { getPublishedResultForCandidate } from "@/server/participants/result-service";
import { resolveInstitutionMediaUrl } from "@/server/institution-workspace/institution-media-urls";

type Props = {
  params: Promise<{ registrationId: string }>;
};

// A result that ends in a number, such as Juara 1, shows that number in the accent colour.
function ResultLabel({ label }: { label: string }) {
  const match = /^(.*\S)\s+(\d+)$/.exec(label);
  if (!match) return <>{label}</>;
  return (
    <>
      {match[1]} <span className="result-hero-rank">{match[2]}</span>
    </>
  );
}

export default async function CandidateResultDetailPage({ params }: Props) {
  const session = await requireRolePage("candidate", {
    callbackPath: "/candidate-dashboard/results",
    missingRoleRedirect: "/auth/verify-role?as=candidate",
  });

  const { registrationId } = await params;
  const db = getDb();

  const [registration] = await db
    .select({
      competitionId: competitionRegistrations.competitionId,
      competitionTitle: competitions.title,
      institutionSlug: institutions.slug,
      competitionSlug: competitions.slug,
      institutionLogoR2Key: institutions.logoR2Key,
    })
    .from(competitionRegistrations)
    .innerJoin(competitions, eq(competitions.id, competitionRegistrations.competitionId))
    .innerJoin(institutions, eq(institutions.id, competitions.institutionId))
    .where(
      and(
        eq(competitionRegistrations.id, registrationId),
        eq(competitionRegistrations.studentId, session.user.id),
      ),
    )
    .limit(1);

  if (!registration) {
    notFound();
  }

  const result = await getPublishedResultForCandidate(
    session.user.id,
    registration.competitionId,
    registrationId,
    db,
  );

  if (!result) {
    notFound();
  }

  const logoUrl = await resolveInstitutionMediaUrl(registration.institutionLogoR2Key);

  return (
    <main className="page-shell app-page candidate-result-detail">
      <PageHeader
        title={registration.competitionTitle}
        titleLead={<InstitutionLogoTile logoUrl={logoUrl} />}
        backHref="/candidate-dashboard/results"
        backName="Hasil kompetisi"
        action={{
          kind: "text",
          href: `/competitions/${registration.institutionSlug}/${registration.competitionSlug}`,
          label: "Lihat kompetisi",
          icon: "eye",
        }}
      />

      <section
        className="result-hero brand-band"
        data-has-notes={result.resultNotes ? true : undefined}
      >
        <div className="result-hero-main">
          <span className="result-hero-icon" aria-hidden="true">
            <Icon name="trophy" size="xl" />
          </span>
          <div className="stack-xs">
            <p className="result-hero-caption">Hasil</p>
            <p className="result-hero-label">
              <ResultLabel label={result.resultLabel} />
            </p>
          </div>
        </div>

        {result.resultNotes ? (
          <div className="result-hero-notes">
            <p className="result-hero-caption">Catatan penyelenggara</p>
            <span className="result-hero-quote" aria-hidden="true">
              “
            </span>
            <p className="result-notes">{result.resultNotes}</p>
          </div>
        ) : null}
      </section>
    </main>
  );
}
