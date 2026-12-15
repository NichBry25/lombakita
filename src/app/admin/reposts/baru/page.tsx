import { PageHeader } from "@/components/ui";
import { RepostForm } from "@/components/reposts/repost-form";
import { EMPTY_REPOST_FORM_VALUES } from "@/components/reposts/repost-form-values";
import { formatWibDateStamp } from "@/lib/dates/date-format";
import { requireRolePage } from "@/server/auth/page-guard";

const REPOST_API_PATH = "/api/platform-ops/reposts";

export default async function NewRepostPage() {
  await requireRolePage("platform_ops", { callbackPath: "/admin/reposts/baru" });

  const initialValues = {
    ...EMPTY_REPOST_FORM_VALUES,
    sourceTakenOn: formatWibDateStamp(new Date()),
  };

  return (
    <main className="page-shell app-page admin-page competition-form-page" data-layout="steps">
      <PageHeader
        title="Repost baru"
        description="Simpan sebagai draf kapan saja. Tayangkan setelah semua isian wajib terisi."
        backHref="/admin/reposts"
        backName="Repost lomba"
      />
      <RepostForm
        competitionId={null}
        status="new"
        initialValues={initialValues}
        apiBasePath={REPOST_API_PATH}
        listHref="/admin/reposts"
        editHrefBase="/admin/reposts"
      />
    </main>
  );
}
