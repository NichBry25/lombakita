import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { RepostForm } from "@/components/reposts/repost-form";
import { toRepostFormValues } from "@/components/reposts/repost-edit-form-values";
import { RepostLockedNotice } from "@/components/reposts/repost-locked-notice";
import { wordsIn } from "@/lib/language/words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { isRepostIdShaped } from "@/lib/reposts/repost-id";
import { requireActiveSessionPage } from "@/server/auth/page-guard";
import { RepostError } from "@/server/reposts/repost-error";
import {
  getManualRepostDetail,
  listPostAsWorkspaces,
  type ManualRepostDetail,
} from "@/server/reposts/repost-manual-service";
import { readRequestLanguage } from "@/server/language/request-language";

const REPOST_API_PATH = "/api/v1/reposts";
const LIST_HREF = "/repost";

// Null means a claim took the repost out of the poster's hands.
const loadDetailOrNotFound = async (
  poster: { userId: string; role: string },
  competitionId: string,
): Promise<ManualRepostDetail | null> => {
  try {
    return await getManualRepostDetail(poster, competitionId);
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    if (error.code === "repost_claimed") return null;
    if (error.code === "repost_not_found" || error.code === "forbidden") notFound();
    throw error;
  }
};

export default async function EditManualRepostPage({
  params,
}: {
  params: Promise<{ competitionId: string }>;
}) {
  const { competitionId } = await params;
  const session = await requireActiveSessionPage({ callbackPath: `/repost/${competitionId}` });
  if (!isRepostIdShaped(competitionId)) notFound();

  const poster = { userId: session.user.id, role: session.user.role };
  const detail = await loadDetailOrNotFound(poster, competitionId);
  const language = await readRequestLanguage();
  const words = wordsIn(REPOST_FORM_WORDS, language).page;

  if (detail === null || detail.repost.claimedAt !== null) {
    return (
      <main className="page-shell app-page admin-page">
        <PageHeader
          title={words.ownListName}
          backHref={LIST_HREF}
          backName={words.ownListName}
          language={language}
        />
        <RepostLockedNotice
          message={words.claimedNotice}
          listHref={LIST_HREF}
          language={language}
        />
      </main>
    );
  }

  const { repost } = detail;
  // The draft's own poster may still change who it is posted as, until it is published.
  const mayChoosePostAs = repost.status === "draft" && repost.createdByUserId === session.user.id;
  const postAsOptions = mayChoosePostAs ? await listPostAsWorkspaces(session.user.id) : [];
  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      {repost.takenDownAt !== null ? (
        <>
          <PageHeader
            title={repost.title === "" ? words.untitledTitle : repost.title}
            backHref={LIST_HREF}
            backName={words.ownListName}
            language={language}
          />
          <RepostLockedNotice
            message={words.takenDownNotice}
            listHref={LIST_HREF}
            language={language}
          />
        </>
      ) : (
        <RepostForm
          heading={repost.title}
          competitionId={repost.id}
          status={repost.status === "draft" ? "draft" : "published"}
          initialValues={toRepostFormValues(detail)}
          initialImages={detail.images}
          apiBasePath={REPOST_API_PATH}
          listHref={LIST_HREF}
          editHrefBase={LIST_HREF}
          areSourceFieldsLocked={detail.sourceFieldsLocked}
          isWorkspaceSuspended={detail.isWorkspaceSuspended}
          poster={{
            expectedUserId: session.user.id,
            postAsOptions,
            postAsInstitutionId: detail.isHouseWorkspace ? "" : repost.institutionId,
            lockedOrganizerName: detail.isHouseWorkspace ? null : detail.workspaceDisplayName,
          }}
        />
      )}
    </main>
  );
}
