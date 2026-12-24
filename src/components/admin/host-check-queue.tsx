"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Button,
  DetailList,
  EmptyState,
  Feedback,
  FormError,
  FormField,
  FormLabel,
  FormTextareaWithLimit,
  Icon,
  SelectField,
  Skeleton,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { getCompetitionTopicLabel } from "@/lib/competitions/topics";
import {
  COMPETITION_GUIDELINES,
  competitionGuidelineTextOf,
} from "@/lib/competitions/competition-guidelines";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { formatContactPhone } from "@/lib/competitions/competition-contacts";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageCountOf, queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";
import {
  DOCUMENT_SCOPE_LABELS,
  type DocumentScope,
} from "@/lib/competitions/document-scope-labels";
import { EmptyValue } from "./empty-value";
import { QueueCard } from "./queue-card";
import { ScheduleTimeline } from "./schedule-timeline";
import { waitingDaysOf, waitingLabelOf } from "./queue-waiting";
import { WaitingBadge } from "./waiting-badge";

// One open host check as the queue route answers it. JSON carries the dates as ISO strings.
export type HostCheckQueueItem = {
  id: string;
  submittedAt: string;
  overdue: boolean;
  host: {
    userId: string;
    fullName: string;
    mobileNumber: string;
    email: string;
    trustRemovedAt: string | null;
    trustRemovalReason: string | null;
  };
  draft: {
    competitionId: string;
    title: string;
    description: string;
    cabang: {
      title: string;
      mode: string | null;
      topics: string[];
      firstWaveAmount: number | null;
    }[];
    images: { id: string; position: number; previewUrl: string | null }[];
    contacts: { id: string; name: string; phone: string; roleLabel: string }[];
    prizes: {
      cabangTitle: string | null;
      rankLabel: string | null;
      title: string;
      cashAmount: number | null;
      isCertificate: boolean;
      description: string | null;
    }[];
    requiredDocuments: { title: string; note: string | null; scope: DocumentScope }[];
    location: string | null;
    registrationStartAt: string | null;
    registrationEndAt: string | null;
    eventStartAt: string | null;
    eventEndAt: string | null;
    resultAnnouncementAt: string | null;
    institutionName: string | null;
  };
  earlierTurnDowns: { reviewedAt: string | null; guidelineItem: string; note: string | null }[];
  // Set when another account whose trust staff removed shares this person's email or phone. It
  // names how it matched and when that trust was removed, never which account.
  removedHostMatch: { matchedBy: ("email" | "phone")[]; removedAt: string } | null;
};

type HostCheckDraft = HostCheckQueueItem["draft"];

type HostCheckDraftCabang = HostCheckDraft["cabang"][number];

type EarlierTurnDown = HostCheckQueueItem["earlierTurnDowns"][number];

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the checks came from, so a page still on its way is not taken for this one.
  | { status: "ready"; items: HostCheckQueueItem[]; total: number; url: string; loadedAt: Date };

type HostCheckPage = { items: HostCheckQueueItem[]; total: number };

type HostCheckDecisionBody =
  | { decision: "approve" }
  | { decision: "turn_down"; guidelineItem: string; note: string };

type HostCheckDecisionAnswer = {
  id: string;
  userId: string;
  status: "approved" | "rejected";
  published: boolean;
};

const QUEUE_URL = "/api/platform-ops/host-checks";

// The service caps a turn-down note at 1000 characters.
const TURN_DOWN_NOTE_MAX_LENGTH = 1000;

const TURN_DOWN_FORM_ID = "host-check-turn-down-form";

const APPROVE_BODY: HostCheckDecisionBody = { decision: "approve" };

const EMPTY_TEXT = "-";
const FREE_LABEL = "Gratis";
const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean pemeriksaan.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Gagal memuat antrean karena gangguan koneksi.";
const APPROVE_FALLBACK = "Pemeriksaan gagal disetujui. Coba lagi.";
const TURN_DOWN_FALLBACK = "Pemeriksaan gagal ditolak. Coba lagi.";
const GUIDELINE_MISSING_MESSAGE = "Pilih pedoman yang tidak dipenuhi.";
const NOTE_MISSING_MESSAGE = "Isi catatan untuk penyelenggara.";
const APPROVED_PUBLISHED_MESSAGE = "Disetujui. Akun ini kini tepercaya dan lombanya sudah tayang.";
const APPROVED_NOT_PUBLISHED_MESSAGE =
  "Disetujui. Akun ini kini tepercaya, tetapi lombanya belum dapat tayang. Penyelenggara diminta menerbitkannya sendiri.";
const CLOSED_DRAFT_GONE_MESSAGE =
  "Draf ini sudah tidak tersedia, jadi pemeriksaan ditutup tanpa persetujuan.";
const TURNED_DOWN_MESSAGE = "Pemeriksaan ditolak dan keluar dari antrean.";

// Refusals of the decision route in the operator's words. Copied from the codes of the decision
// service and the operator actor, because those modules load the database client and this is a
// client component.
const HOST_CHECK_DECISION_ERROR_COPY: Partial<Record<string, string>> = {
  invalid_payload: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  host_check_not_found: "Pemeriksaan tidak ditemukan. Muat ulang halaman lalu coba lagi.",
  host_check_already_decided:
    "Pemeriksaan ini sudah diputuskan. Muat ulang halaman untuk melihat antrean terbaru.",
  host_check_guideline_required: "Pilih pedoman yang tidak dipenuhi.",
  host_check_guideline_unknown:
    "Pedoman itu tidak ada dalam daftar. Muat ulang halaman lalu pilih lagi.",
  host_check_note_required: "Isi catatan untuk penyelenggara, maksimal 1000 karakter.",
  host_check_target_not_host:
    "Akun ini tidak memegang peran penyelenggara, jadi tidak dapat disetujui. Tolak pemeriksaan ini untuk menutupnya.",
  account_deactivated: "Data akun ini sudah dihapus. Tindakan ini tidak tersedia.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
  operator_actor_is_target: "Anda tidak dapat memeriksa lomba akun Anda sendiri.",
};

const GUIDELINE_OPTIONS = COMPETITION_GUIDELINES.map(({ code, text }) => ({
  value: code,
  label: text,
}));

// The moment is taken here, when the answer arrives, so the waiting days and the timeline of every
// card agree and a render stays pure.
const queueStateOf = (loaded: HostCheckPage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

const decisionRefusalOf = async (response: Response, fallback: string): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  return errorMessageFor(payload?.error?.code, HOST_CHECK_DECISION_ERROR_COPY, fallback);
};

// A check whose draft was deleted or is no longer a draft closes without a judgment, so an
// approval of it answers status rejected.
const decisionSuccessMessageOf = (
  body: HostCheckDecisionBody,
  answer: HostCheckDecisionAnswer,
): string => {
  if (body.decision === "turn_down") return TURNED_DOWN_MESSAGE;
  if (answer.status === "rejected") return CLOSED_DRAFT_GONE_MESSAGE;
  return answer.published ? APPROVED_PUBLISHED_MESSAGE : APPROVED_NOT_PUBLISHED_MESSAGE;
};

const cabangFeeLabelOf = (cabang: HostCheckDraftCabang): string => {
  if (cabang.firstWaveAmount === null) return FREE_LABEL;
  return formatRupiah(cabang.firstWaveAmount, "IDR");
};

const cabangTitleLabelOf = (cabang: HostCheckDraftCabang): string => cabang.title || EMPTY_TEXT;

const cabangModeLabelOf = (cabang: HostCheckDraftCabang): string =>
  getCompetitionModeLabel(cabang.mode) || EMPTY_TEXT;

const cabangTopicsLabelOf = (cabang: HostCheckDraftCabang): string =>
  cabang.topics.map(getCompetitionTopicLabel).join(", ") || EMPTY_TEXT;

// A draft with several cabang names each one. A single cabang is the competition itself, so its
// title is left out.
const cabangLineOf = (cabang: HostCheckDraftCabang, namesCabang: boolean): string => {
  const details = [
    cabangModeLabelOf(cabang),
    cabangTopicsLabelOf(cabang),
    cabangFeeLabelOf(cabang),
  ];
  return (namesCabang ? [cabangTitleLabelOf(cabang), ...details] : details).join(" · ");
};

// The single cabang of a draft, in the header line.
const singleCabangPartsOf = (draft: HostCheckDraft): string[] => {
  const [cabang] = draft.cabang;
  if (!cabang) return [EMPTY_TEXT];
  return [cabangTopicsLabelOf(cabang), cabangModeLabelOf(cabang), cabangFeeLabelOf(cabang)];
};

const cabangPartsOf = (draft: HostCheckDraft): string[] => {
  if (draft.cabang.length > 1) return [`${draft.cabang.length} cabang`];
  return singleCabangPartsOf(draft);
};

const metaLineOf = (draft: HostCheckDraft): string =>
  [draft.institutionName ?? EMPTY_TEXT, ...cabangPartsOf(draft)].join(" · ");

function DraftCabangList({ cabang }: { cabang: HostCheckDraftCabang[] }) {
  if (cabang.length === 0) return <EmptyValue />;
  const namesCabang = cabang.length > 1;
  return (
    <ul className="stack-xs">
      {cabang.map((entry, index) => (
        <li key={index}>{cabangLineOf(entry, namesCabang)}</li>
      ))}
    </ul>
  );
}

function DraftContacts({ draft }: { draft: HostCheckDraft }) {
  if (draft.contacts.length === 0) return <EmptyValue />;
  return (
    <ul className="stack-xs">
      {draft.contacts.map((contact) => (
        <li key={contact.id}>
          {[contact.name, contact.roleLabel, formatContactPhone(contact.phone)].join(" · ")}
        </li>
      ))}
    </ul>
  );
}

type HostCheckDraftPrize = HostCheckDraft["prizes"][number];

// A prize in the words staff check against the guideline: its rank, its name, what it gives.
const prizeLineOf = (prize: HostCheckDraftPrize, showsCabang: boolean): string => {
  const given = [
    prize.cashAmount === null ? null : formatRupiah(prize.cashAmount, "IDR"),
    prize.isCertificate ? "Sertifikat" : null,
  ].filter((part) => part !== null);
  const parts = [
    showsCabang ? prize.cabangTitle : null,
    prize.rankLabel,
    prize.title,
    given.join(" dan ") || null,
    prize.description,
  ];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
};

function DraftPrizes({ draft }: { draft: HostCheckDraft }) {
  if (draft.prizes.length === 0) return <EmptyValue />;
  const showsCabang = draft.cabang.length > 1;
  return (
    <ul className="stack-xs">
      {draft.prizes.map((prize, index) => (
        <li key={index}>{prizeLineOf(prize, showsCabang)}</li>
      ))}
    </ul>
  );
}

// The documents asked from entrants, with from whom on a team when the draft takes teams.
function DraftDocuments({ draft }: { draft: HostCheckDraft }) {
  if (draft.requiredDocuments.length === 0) return <EmptyValue />;
  const takesTeams = draft.cabang.some(
    (cabang) => cabang.mode === "team" || cabang.mode === "both",
  );
  return (
    <ul className="stack-xs">
      {draft.requiredDocuments.map((document, index) => (
        <li key={index}>
          {[
            document.title,
            takesTeams ? DOCUMENT_SCOPE_LABELS[document.scope] : null,
            document.note,
          ]
            .filter((part) => part !== null && part !== "")
            .join(" · ")}
        </li>
      ))}
    </ul>
  );
}

function DraftPosters({ draft }: { draft: HostCheckDraft }) {
  if (draft.images.length === 0) return <EmptyValue />;
  return (
    <ul className="repost-image-grid">
      {draft.images.map((image) => (
        <li key={image.id} className="repost-image-tile">
          {image.previewUrl ? (
            // The address is a short-lived presigned link, so the optimiser cannot cache it.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={image.previewUrl}
              alt={`Poster ${draft.title} ${image.position + 1}`}
              loading="lazy"
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const textOrEmptyValue = (text: string) => (text ? text : <EmptyValue />);

const hostRowsOf = (item: HostCheckQueueItem) => {
  const { host, draft } = item;
  return [
    { label: "Nama", value: textOrEmptyValue(host.fullName) },
    { label: "Nomor ponsel", value: textOrEmptyValue(host.mobileNumber) },
    { label: "Email akun", value: textOrEmptyValue(host.email) },
    { label: "Kontak panitia", value: <DraftContacts draft={draft} /> },
    { label: "Lokasi", value: textOrEmptyValue(getCompetitionLocationLabel(draft.location)) },
  ];
};

const scheduleStepsOf = (draft: HostCheckDraft) => [
  { label: "Pendaftaran dibuka", value: draft.registrationStartAt },
  { label: "Pendaftaran ditutup", value: draft.registrationEndAt },
  { label: "Pelaksanaan mulai", value: draft.eventStartAt },
  { label: "Pelaksanaan selesai", value: draft.eventEndAt },
  { label: "Pengumuman hasil", value: draft.resultAnnouncementAt },
];

// An approval clears a staff trust removal, so staff see the removal and its reason before they
// decide.
function TrustRemovedNote({ removedAt, reason }: { removedAt: string; reason: string | null }) {
  return (
    <Feedback tone="warning">
      <p>
        Status tepercaya akun ini dicabut staf pada{" "}
        <LocalDate value={removedAt} format="longDate" />. Menyetujui pemeriksaan ini membuat akun
        ini tepercaya lagi.
      </p>
      {reason !== null ? <p>{`Alasan pencabutan: ${reason}`}</p> : null}
    </Feedback>
  );
}

type RemovedHostMatch = NonNullable<HostCheckQueueItem["removedHostMatch"]>;

// The words before the removal date, by what this account shares with the removed one.
const removedHostMatchLeadOf = (matchedBy: RemovedHostMatch["matchedBy"]): string => {
  const byEmail = matchedBy.includes("email");
  const byPhone = matchedBy.includes("phone");
  if (byEmail && byPhone) {
    return "Email dan nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada";
  }
  if (byEmail) return "Email akun ini sama dengan akun yang status tepercayanya dicabut pada";
  return "Nomor ponsel akun ini sama dengan akun yang status tepercayanya dicabut pada";
};

// Staff see that this person shares an email or phone with a host whose trust staff removed, and
// when, before they decide. The other account is never named.
function RemovedHostMatchNote({ match }: { match: RemovedHostMatch }) {
  return (
    <Feedback tone="warning">
      <p>
        {removedHostMatchLeadOf(match.matchedBy)}{" "}
        <LocalDate value={match.removedAt} format="longDate" />.
      </p>
    </Feedback>
  );
}

function EarlierTurnDownLine({ turnDown }: { turnDown: EarlierTurnDown }) {
  const guidelineText =
    competitionGuidelineTextOf(turnDown.guidelineItem) ?? turnDown.guidelineItem;
  return (
    <li>
      {"Ditolak "}
      <LocalDate value={turnDown.reviewedAt ?? ""} format="longDate" />
      {`: ${guidelineText} ${turnDown.note ?? ""}`}
    </li>
  );
}

function EarlierTurnDowns({ turnDowns }: { turnDowns: EarlierTurnDown[] }) {
  return (
    <div className="stack-xs">
      <h3>Penolakan sebelumnya</h3>
      <ul className="stack-xs muted-copy">
        {turnDowns.map((turnDown, index) => (
          <EarlierTurnDownLine key={index} turnDown={turnDown} />
        ))}
      </ul>
    </div>
  );
}

function HostCheckMain({ item, now }: { item: HostCheckQueueItem; now: Date }) {
  return (
    <>
      {item.host.trustRemovedAt ? (
        <TrustRemovedNote
          removedAt={item.host.trustRemovedAt}
          reason={item.host.trustRemovalReason}
        />
      ) : null}
      {item.removedHostMatch ? <RemovedHostMatchNote match={item.removedHostMatch} /> : null}
      <DetailList
        rows={hostRowsOf(item)}
        layout="stacked"
        className="queue-card-facts queue-card-facts-wide"
      />
      {item.draft.cabang.length > 1 ? (
        <DetailList
          rows={[{ label: "Cabang lomba", value: <DraftCabangList cabang={item.draft.cabang} /> }]}
          layout="stacked"
        />
      ) : null}
      <ScheduleTimeline steps={scheduleStepsOf(item.draft)} now={now} />
      <DetailList
        rows={[
          { label: "Hadiah", value: <DraftPrizes draft={item.draft} /> },
          { label: "Dokumen peserta", value: <DraftDocuments draft={item.draft} /> },
          { label: "Poster", value: <DraftPosters draft={item.draft} /> },
        ]}
        layout="stacked"
        className="queue-card-facts queue-card-facts-wide"
      />
      {item.earlierTurnDowns.length > 0 ? (
        <EarlierTurnDowns turnDowns={item.earlierTurnDowns} />
      ) : null}
    </>
  );
}

function HostCheckStatus({ item, now }: { item: HostCheckQueueItem; now: Date }) {
  const waitingDays = waitingDaysOf(item.submittedAt, now);
  return (
    <>
      <WaitingBadge overdue={item.overdue} label={waitingLabelOf(item.overdue, waitingDays)} />
      <p>
        {"Dikirim "}
        <strong>
          <LocalDate value={item.submittedAt} format="shortDateTime" />
        </strong>
      </p>
    </>
  );
}

function HostCheckActions({
  onApprove,
  onTurnDown,
}: {
  onApprove: () => void;
  onTurnDown: () => void;
}) {
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onTurnDown}>
        Tolak
      </Button>
      <Button type="button" size="sm" leadingIcon={<Icon name="check" />} onClick={onApprove}>
        Setujui dan tayangkan
      </Button>
    </>
  );
}

function HostCheckCard({
  item,
  now,
  onApprove,
  onTurnDown,
}: {
  item: HostCheckQueueItem;
  now: Date;
  onApprove: () => void;
  onTurnDown: () => void;
}) {
  return (
    <QueueCard
      title={item.draft.title}
      meta={metaLineOf(item.draft)}
      headerAside={
        item.draft.description ? (
          <p className="queue-card-description">{item.draft.description}</p>
        ) : null
      }
      main={<HostCheckMain item={item} now={now} />}
      status={<HostCheckStatus item={item} now={now} />}
      statusUnderMetaOnPhone
      actions={<HostCheckActions onApprove={onApprove} onTurnDown={onTurnDown} />}
    />
  );
}

// The pop-up covers the card, so it names the draft it turns down.
const turnDownConsequenceOf = (item: HostCheckQueueItem): string =>
  `Draf ${item.draft.title} dari ${item.host.fullName} tidak tayang. Penyelenggara membaca pedoman dan catatan ini.`;

// The pop-up footer submits this form. A missing item or note shows its field error and sends
// nothing.
function TurnDownForm({
  consequence,
  onSubmit,
}: {
  consequence: string;
  onSubmit: (guidelineItem: string, note: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [guidelineItem, setGuidelineItem] = useState("");
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const showsGuidelineError = hasTriedToSubmit && guidelineItem === "";
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;
  // A refused submit moves focus to the first field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (guidelineItem === "" || trimmedNote.length === 0) {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    void runModalTask(() => onSubmit(guidelineItem, trimmedNote));
  };

  return (
    <form id={TURN_DOWN_FORM_ID} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{consequence}</p>
      <FormField>
        <FormLabel htmlFor="host-check-guideline" required>
          Pedoman yang tidak dipenuhi
        </FormLabel>
        <SelectField
          id="host-check-guideline"
          label="Pedoman yang tidak dipenuhi"
          required
          options={GUIDELINE_OPTIONS}
          value={guidelineItem}
          onChange={setGuidelineItem}
          aria-invalid={showsGuidelineError}
          aria-describedby={showsGuidelineError ? "host-check-guideline-error" : undefined}
        />
        {showsGuidelineError ? (
          <FormError id="host-check-guideline-error">{GUIDELINE_MISSING_MESSAGE}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="host-check-note" required>
          Catatan untuk penyelenggara
        </FormLabel>
        <FormTextareaWithLimit
          id="host-check-note"
          value={note}
          maxLength={TURN_DOWN_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? NOTE_MISSING_MESSAGE : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

// The staff host check queue: open checks on live drafts, oldest first, each approved or turned
// down through the decision route.
export function HostCheckQueue() {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, setPage, pageSize, changePageSize } = useServerPagedRows(QUEUE_PAGE_SIZE);
  const queueUrl = `${QUEUE_URL}?${new URLSearchParams(queuePageParamsOf(page, pageSize))}`;

  // Reads one page of the queue, or answers null after a toast. It sets no state, so the mount
  // effect and the reload can both await it.
  const fetchHostChecks = useCallback(async (): Promise<HostCheckPage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        addToast({ type: "error", message: QUEUE_LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as {
        hostChecks: HostCheckQueueItem[];
        total?: number;
      };
      return { items: payload.hostChecks, total: payload.total ?? payload.hostChecks.length };
    } catch {
      addToast({ type: "error", message: QUEUE_LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast, queueUrl]);

  const reload = useCallback(async () => {
    setQueue({ status: "loading" });
    const loaded = await fetchHostChecks();
    setQueue(queueStateOf(loaded, queueUrl));
  }, [fetchHostChecks, queueUrl]);

  useEffect(() => {
    let active = true;
    void fetchHostChecks().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchHostChecks, queueUrl]);

  // The pop-up shows the waiting and a refusal, so this reports an outcome and toasts only the
  // success.
  const requestDecision = useCallback(
    async (checkId: string, body: HostCheckDecisionBody): Promise<ModalOutcome> => {
      const fallback = body.decision === "approve" ? APPROVE_FALLBACK : TURN_DOWN_FALLBACK;
      try {
        const response = await fetch(`${QUEUE_URL}/${encodeURIComponent(checkId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          return { ok: false, message: await decisionRefusalOf(response, fallback) };
        }
        const payload = (await response.json()) as { hostCheck: HostCheckDecisionAnswer };
        addToast({ type: "success", message: decisionSuccessMessageOf(body, payload.hostCheck) });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR_MESSAGE };
      }
    },
    [addToast, reload],
  );

  const confirmApprove = (item: HostCheckQueueItem) => {
    openModal({
      title: "Setujui dan tayangkan?",
      body: `Akun ini menjadi tepercaya dan draf ${item.draft.title} langsung tayang.`,
      alert: true,
      actions: [
        { label: "Batal" },
        {
          label: "Setujui",
          variant: "primary",
          onClick: () => requestDecision(item.id, APPROVE_BODY),
        },
      ],
    });
  };

  const openTurnDown = (item: HostCheckQueueItem) => {
    openModal({
      title: "Tolak pemeriksaan ini?",
      wide: true,
      formId: TURN_DOWN_FORM_ID,
      body: (
        <TurnDownForm
          consequence={turnDownConsequenceOf(item)}
          onSubmit={(guidelineItem, note) =>
            requestDecision(item.id, { decision: "turn_down", guidelineItem, note })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Tolak", variant: "primary" }],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat pemeriksaan penyelenggara"
      >
        <Skeleton variant="media" />
        <Skeleton variant="media" />
        <Skeleton variant="media" />
      </div>
    );
  }

  if (queue.status === "failed") {
    return (
      <EmptyState
        kind="not-found"
        title="Antrean belum dapat dimuat"
        description="Muat ulang untuk mencoba lagi."
        action={{ label: "Muat ulang", onSelect: () => void reload() }}
      />
    );
  }

  // A decision can empty the last page, so the queue steps back to the page before it.
  if (queue.items.length === 0 && page > 1) {
    setPage(page - 1);
    return null;
  }

  if (queue.items.length === 0) {
    return (
      <EmptyState
        kind="queue-clear"
        title="Antrean sudah bersih"
        description="Tidak ada lomba yang menunggu pemeriksaan."
      />
    );
  }

  return (
    <div className="stack-md">
      <ul className="stack-md">
        {queue.items.map((item) => (
          <HostCheckCard
            key={item.id}
            item={item}
            now={queue.loadedAt}
            onApprove={() => confirmApprove(item)}
            onTurnDown={() => openTurnDown(item)}
          />
        ))}
      </ul>
      <TablePaging
        label="Halaman pemeriksaan penyelenggara"
        className="card-list-paging"
        firstIndex={(page - 1) * pageSize}
        shownCount={queue.items.length}
        total={queue.total}
        page={page}
        totalPages={queuePageCountOf(queue.total, pageSize)}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={changePageSize}
      />
    </div>
  );
}
