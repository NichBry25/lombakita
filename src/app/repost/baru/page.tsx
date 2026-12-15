import { ButtonLink, Feedback, PageHeader } from "@/components/ui";
import { RepostForm, type RepostFormBack } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import { sessionHasRole } from "@/lib/access/roles";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { requireActiveSessionPage, requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { RepostError } from "@/server/reposts/repost-error";
import { assertAccountMayActOnReposts } from "@/server/reposts/repost-manual-mutation";
import { listPostAsWorkspaces } from "@/server/reposts/repost-manual-service";

const PAGE_PATH = "/repost/baru";
const PAGE_TITLE = "Repost baru";
const POSTER_API_PATH = "/api/v1/reposts";
const POSTER_LIST_HREF = "/repost";
const STAFF_API_PATH = "/api/platform-ops/reposts";
const STAFF_LIST_HREF = "/admin/reposts";
const CAME_FROM_LIST = "daftar";
const CHOOSER_BACK: RepostFormBack = { href: "/tambah-lomba", label: "Kembali ke Tambah lomba" };

// The form is reached from the chooser or from a list of reposts, and its back button returns there.
const backOf = (cameFrom: string | undefined, listHref: string): RepostFormBack =>
  cameFrom === CAME_FROM_LIST
    ? { href: listHref, label: "Kembali ke daftar repost" }
    : CHOOSER_BACK;

const loadPosterRefusalMessage = async (userId: string): Promise<string | null> => {
  try {
    await assertAccountMayActOnReposts(userId, getDb());
    return null;
  } catch (error) {
    if (error instanceof RepostError) return error.message;
    throw error;
  }
};

// One form for every account. A platform staff account saves through the staff address, so its
// repost keeps the staff kind and a staff record of each change. Any other account saves a repost
// of its own.
export default async function NewRepostPage({
  searchParams,
}: {
  searchParams: Promise<{ dari?: string }>;
}) {
  const session = await requireActiveSessionPage({ callbackPath: PAGE_PATH });
  const { dari: cameFrom } = await searchParams;
  const initialValues = {
    ...EMPTY_REPOST_FORM_VALUES,
    sourceTakenOn: formatWibDateStamp(new Date()),
  };

  if (sessionHasRole(session.user.role, session.user.verifiedRoles, "platform_ops")) {
    await requireRolePage("platform_ops", { callbackPath: PAGE_PATH });
    return (
      <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
        <PageHeader title={PAGE_TITLE} />
        <RepostForm
          competitionId={null}
          status="new"
          initialValues={initialValues}
          apiBasePath={STAFF_API_PATH}
          listHref={STAFF_LIST_HREF}
          editHrefBase={STAFF_LIST_HREF}
          back={backOf(cameFrom, STAFF_LIST_HREF)}
        />
      </main>
    );
  }

  const userId = session.user.id;
  const refusalMessage = await loadPosterRefusalMessage(userId);
  if (refusalMessage !== null) {
    return (
      <main className="page-shell app-page admin-page">
        <PageHeader title={PAGE_TITLE} />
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
  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      <PageHeader title={PAGE_TITLE} />
      <RepostForm
        competitionId={null}
        status="new"
        initialValues={initialValues}
        apiBasePath={POSTER_API_PATH}
        listHref={POSTER_LIST_HREF}
        editHrefBase={POSTER_LIST_HREF}
        back={backOf(cameFrom, POSTER_LIST_HREF)}
        poster={{ expectedUserId: userId, postAsOptions, lockedOrganizerName: null }}
      />
    </main>
  );
}
