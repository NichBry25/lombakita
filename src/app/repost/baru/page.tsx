import { ButtonLink, Feedback, PageHeader } from "@/components/ui";
import { RepostForm, type RepostFormBack } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import { sessionHasRole } from "@/lib/access/roles";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { REPOST_REFUSAL_WORDS } from "@/lib/language/words/repost-refusal-words";
import { requireActiveSessionPage, requireRolePage } from "@/server/auth/page-guard";
import { getDb } from "@/server/db/client";
import { RepostError } from "@/server/reposts/repost-error";
import { assertAccountMayActOnReposts } from "@/server/reposts/repost-manual-mutation";
import { listPostAsWorkspaces } from "@/server/reposts/repost-manual-service";
import { readRequestLanguage } from "@/server/language/request-language";

const PAGE_PATH = "/repost/baru";
const POSTER_API_PATH = "/api/v1/reposts";
const POSTER_LIST_HREF = "/repost";
const STAFF_API_PATH = "/api/platform-ops/reposts";
const STAFF_LIST_HREF = "/admin/reposts";
const CAME_FROM_LIST = "daftar";
const CHOOSER_HREF = "/tambah-lomba";

// The form is reached from the chooser or from a list of reposts, and its back button returns there.
const backOf = (
  cameFrom: string | undefined,
  listHref: string,
  language: AppLanguage,
): RepostFormBack => {
  const words = wordsIn(REPOST_FORM_WORDS, language).page;
  if (cameFrom === CAME_FROM_LIST) return { href: listHref, label: words.backToList };
  return { href: addressInLanguage(language, CHOOSER_HREF), label: words.backToAddCompetition };
};

const loadPosterRefusalMessage = async (
  userId: string,
  language: AppLanguage,
): Promise<string | null> => {
  try {
    await assertAccountMayActOnReposts(userId, getDb());
    return null;
  } catch (error) {
    if (!(error instanceof RepostError)) throw error;
    const sentences: Partial<Record<string, string>> = wordsIn(
      REPOST_REFUSAL_WORDS,
      language,
    ).accountRefusals;
    return sentences[error.code] ?? error.message;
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
  const language = await readRequestLanguage();
  const words = wordsIn(REPOST_FORM_WORDS, language).page;
  const initialValues = {
    ...EMPTY_REPOST_FORM_VALUES,
    sourceTakenOn: formatWibDateStamp(new Date()),
  };

  if (sessionHasRole(session.user.role, session.user.verifiedRoles, "platform_ops")) {
    await requireRolePage("platform_ops", { callbackPath: PAGE_PATH });
    return (
      <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
        <RepostForm
          heading={words.newTitle}
          competitionId={null}
          status="new"
          initialValues={initialValues}
          apiBasePath={STAFF_API_PATH}
          listHref={STAFF_LIST_HREF}
          editHrefBase={STAFF_LIST_HREF}
          back={backOf(cameFrom, STAFF_LIST_HREF, language)}
        />
      </main>
    );
  }

  const userId = session.user.id;
  const refusalMessage = await loadPosterRefusalMessage(userId, language);
  if (refusalMessage !== null) {
    return (
      <main className="page-shell app-page admin-page">
        <PageHeader title={words.newTitle} />
        <Feedback tone="warning">{refusalMessage}</Feedback>
        <div>
          <ButtonLink href={addressInLanguage(language, "/competitions")} variant="outline">
            {words.seeCompetitionList}
          </ButtonLink>
        </div>
      </main>
    );
  }

  const postAsOptions = await listPostAsWorkspaces(userId);
  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      <RepostForm
        heading={words.newTitle}
        competitionId={null}
        status="new"
        initialValues={initialValues}
        apiBasePath={POSTER_API_PATH}
        listHref={POSTER_LIST_HREF}
        editHrefBase={POSTER_LIST_HREF}
        back={backOf(cameFrom, POSTER_LIST_HREF, language)}
        poster={{ expectedUserId: userId, postAsOptions, lockedOrganizerName: null }}
      />
    </main>
  );
}
