import { ButtonLink, Feedback, PageHeader } from "@/components/ui";
import { RepostForm } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { RepostError } from "@/server/reposts/repost-error";
import { assertAccountMayActOnReposts } from "@/server/reposts/repost-manual-mutation";
import { listPostAsWorkspaces } from "@/server/reposts/repost-manual-service";

const REPOST_API_PATH = "/api/v1/reposts";
const LIST_HREF = "/repost";

const loadPosterRefusalMessage = async (userId: string): Promise<string | null> => {
  try {
    await assertAccountMayActOnReposts(userId, getDb());
    return null;
  } catch (error) {
    if (error instanceof RepostError) return error.message;
    throw error;
  }
};

export default async function NewManualRepostPage() {
  const session = await requireActiveSessionPage({ callbackPath: "/repost/baru" });
  const userId = session.user.id;

  const refusalMessage = await loadPosterRefusalMessage(userId);
  if (refusalMessage !== null) {
    return (
      <main className="page-shell app-page admin-page">
        <PageHeader title="Tambah lomba" />
        <Feedback tone="warning">{refusalMessage}</Feedback>
        <div>
          <ButtonLink href="/competitions" variant="outline">
            Lihat daftar lomba
          </ButtonLink>
        </div>
      </main>
    );
  }

  const postAsOptions = await listPostAsWorkspaces(userId);
  const initialValues = {
    ...EMPTY_REPOST_FORM_VALUES,
    sourceTakenOn: formatWibDateStamp(new Date()),
  };

  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      <PageHeader title="Tambah lomba" />
      <RepostForm
        competitionId={null}
        status="new"
        initialValues={initialValues}
        apiBasePath={REPOST_API_PATH}
        listHref={LIST_HREF}
        editHrefBase={LIST_HREF}
        poster={{ expectedUserId: userId, postAsOptions, lockedOrganizerName: null }}
      />
    </main>
  );
}
