"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { waveEndText } from "@/components/institution/paid-publish-consent";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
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
  competitionGuidelinesIn,
  competitionGuidelineTextIn,
} from "@/lib/competitions/competition-guidelines";
import { getCompetitionLocationLabel } from "@/lib/competitions/locations";
import { getCompetitionModeLabel } from "@/lib/competitions/modes";
import { formatContactPhone } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { formatRupiah } from "@/lib/finance/payment-display";
import { shownStoredText } from "@/lib/accounts/shown-stored-text";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { COMPETITION_PAGE_WORDS } from "@/lib/language/words/competition-page-words";
import { HOST_CHECK_QUEUE_WORDS } from "@/lib/language/words/host-check-queue-words";
import { UI_WORDS } from "@/lib/language/words/ui-words";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";
import type { DocumentScope } from "@/lib/competitions/document-scope-labels";
import { EmptyValue } from "./empty-value";
import { QueueCard } from "./queue-card";
import { ScheduleTimeline } from "./schedule-timeline";
import { StaffTextLanguageNote, useStaffTextLanguageNoteId } from "./staff-text-language-note";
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
    slug: string;
    description: string;
    cabang: {
      title: string;
      mode: string | null;
      topics: string[];
      description: string | null;
      feeWaves: { amount: number; endsOn: string | null }[];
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
    stages: {
      title: string;
      description: string | null;
      startsAt: string | null;
      endsAt: string | null;
      platformLabel: string | null;
    }[];
    location: string | null;
    locationCity: string | null;
    eligibilityNote: string | null;
    guidebookUrl: string | null;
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

const hostCheckWordsIn = (language: AppLanguage) => wordsIn(HOST_CHECK_QUEUE_WORDS, language);

const guidelineOptionsIn = (language: AppLanguage) =>
  competitionGuidelinesIn(language).map(({ code, text }) => ({ value: code, label: text }));

// A code the list does not hold is shown as it is stored.
const guidelineTextIn = (code: string, language: AppLanguage): string =>
  competitionGuidelineTextIn(code, language) ?? code;

// The moment is taken here, when the answer arrives, so the waiting days and the timeline of every
// card agree and a render stays pure.
const queueStateOf = (loaded: HostCheckPage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url, loadedAt: new Date() };
};

const decisionRefusalOf = async (
  response: Response,
  fallback: string,
  language: AppLanguage,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string };
  } | null;
  return errorMessageFor(
    payload?.error?.code,
    hostCheckWordsIn(language).refusals,
    fallback,
    language,
  );
};

// A check whose draft was deleted or is no longer a draft closes without a judgment, so an
// approval of it answers status rejected.
const decisionSuccessMessageOf = (
  body: HostCheckDecisionBody,
  answer: HostCheckDecisionAnswer,
  language: AppLanguage,
): string => {
  const words = hostCheckWordsIn(language);
  if (body.decision === "turn_down") return words.turnedDown;
  if (answer.status === "rejected") return words.closedDraftGone;
  return answer.published ? words.approvedAndPublished : words.approvedNotPublished;
};

const amountLabelOf = (amount: number, language: AppLanguage): string =>
  formatRupiah(amount, "IDR", language);

// The price of the first fee wave, which is the whole price of a cabang with one wave.
const cabangFeeLabelOf = (cabang: HostCheckDraftCabang, language: AppLanguage): string => {
  const [firstWave] = cabang.feeWaves;
  if (!firstWave) return hostCheckWordsIn(language).free;
  return amountLabelOf(firstWave.amount, language);
};

const hasSeveralFeeWaves = (cabang: HostCheckDraftCabang): boolean => cabang.feeWaves.length > 1;

const cabangTitleLabelOf = (cabang: HostCheckDraftCabang): string => cabang.title || EMPTY_TEXT;

const cabangModeLabelOf = (cabang: HostCheckDraftCabang, language: AppLanguage): string =>
  getCompetitionModeLabel(cabang.mode, language) || EMPTY_TEXT;

const cabangTopicsLabelOf = (cabang: HostCheckDraftCabang, language: AppLanguage): string =>
  cabang.topics.map((topic) => getCompetitionTopicLabel(topic, language)).join(", ") || EMPTY_TEXT;

// A draft with several cabang names each one. A single cabang is the competition itself, so its
// title is left out. A cabang with several fee waves lists its prices under the line.
const cabangLineOf = (
  cabang: HostCheckDraftCabang,
  namesCabang: boolean,
  language: AppLanguage,
): string => {
  const details = [
    cabangModeLabelOf(cabang, language),
    cabangTopicsLabelOf(cabang, language),
    ...(hasSeveralFeeWaves(cabang) ? [] : [cabangFeeLabelOf(cabang, language)]),
  ];
  return (namesCabang ? [cabangTitleLabelOf(cabang), ...details] : details).join(" · ");
};

// The single cabang of a draft, in the header line.
const singleCabangPartsOf = (draft: HostCheckDraft, language: AppLanguage): string[] => {
  const [cabang] = draft.cabang;
  if (!cabang) return [EMPTY_TEXT];
  return [
    cabangTopicsLabelOf(cabang, language),
    cabangModeLabelOf(cabang, language),
    cabangFeeLabelOf(cabang, language),
  ];
};

const cabangPartsOf = (draft: HostCheckDraft, language: AppLanguage): string[] => {
  if (draft.cabang.length > 1) {
    return [hostCheckWordsIn(language).branchCount(draft.cabang.length)];
  }
  return singleCabangPartsOf(draft, language);
};

const shownInstitutionNameOf = (draft: HostCheckDraft, language: AppLanguage): string =>
  draft.institutionName === null ? EMPTY_TEXT : shownStoredText(draft.institutionName, language);

const metaLineOf = (draft: HostCheckDraft, language: AppLanguage): string =>
  [shownInstitutionNameOf(draft, language), ...cabangPartsOf(draft, language)].join(" · ");

function CabangFeeWaves({ cabang }: { cabang: HostCheckDraftCabang }) {
  const language = useLanguage();
  return cabang.feeWaves.map((wave, index) => (
    <div key={index}>
      {[amountLabelOf(wave.amount, language), waveEndText({ endDate: wave.endsOn }, language)].join(
        " · ",
      )}
    </div>
  ));
}

// The header line holds what a single cabang has, apart from a description and further fee waves.
const showsCabangList = (cabang: HostCheckDraftCabang[]): boolean => {
  if (cabang.length > 1) return true;
  return cabang.some((entry) => Boolean(entry.description) || hasSeveralFeeWaves(entry));
};

function DraftCabangList({ cabang }: { cabang: HostCheckDraftCabang[] }) {
  const language = useLanguage();
  if (cabang.length === 0) return <EmptyValue />;
  const namesCabang = cabang.length > 1;
  return (
    <ul className="stack-xs">
      {cabang.map((entry, index) => (
        <li key={index}>
          <div>{cabangLineOf(entry, namesCabang, language)}</div>
          {hasSeveralFeeWaves(entry) ? <CabangFeeWaves cabang={entry} /> : null}
          {entry.description ? <div className="summary-lines">{entry.description}</div> : null}
        </li>
      ))}
    </ul>
  );
}

function DraftEligibility({ note }: { note: string | null }) {
  if (!note) return <EmptyValue />;
  return <div className="summary-lines">{note}</div>;
}

const WEB_ADDRESS_PREFIX = /^https?:\/\//i;

// The address is the link text, so staff see where it leads before they follow it.
function DraftGuidebook({ address }: { address: string | null }) {
  if (!address) return <EmptyValue />;
  if (!WEB_ADDRESS_PREFIX.test(address)) return address;
  return (
    <a className="queue-card-address" href={address} target="_blank" rel="noopener noreferrer">
      {address}
    </a>
  );
}

type HostCheckDraftStage = HostCheckDraft["stages"][number];

// The start and the end of a stage, or the one of them that is stored.
function StageDates({ stage }: { stage: HostCheckDraftStage }) {
  const { dateRangeJoin } = useWords(COMPETITION_PAGE_WORDS);
  const stored = [stage.startsAt, stage.endsAt].filter((moment) => moment !== null);
  return stored.map((moment, index) => (
    <Fragment key={index}>
      {index > 0 ? dateRangeJoin : null}
      <LocalDate value={moment} format="shortDateTime" />
    </Fragment>
  ));
}

function DraftStageLine({ stage }: { stage: HostCheckDraftStage }) {
  const hasDates = stage.startsAt !== null || stage.endsAt !== null;
  return (
    <li>
      <div>
        {[stage.title, stage.platformLabel].filter(Boolean).join(" · ")}
        {hasDates ? (
          <>
            {" · "}
            <StageDates stage={stage} />
          </>
        ) : null}
      </div>
      {stage.description ? <div className="summary-lines">{stage.description}</div> : null}
    </li>
  );
}

function DraftStages({ stages }: { stages: HostCheckDraftStage[] }) {
  if (stages.length === 0) return <EmptyValue />;
  return (
    <ul className="stack-xs">
      {stages.map((stage, index) => (
        <DraftStageLine key={index} stage={stage} />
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
const prizeLineOf = (
  prize: HostCheckDraftPrize,
  showsCabang: boolean,
  language: AppLanguage,
): string => {
  const words = hostCheckWordsIn(language);
  const given = [
    prize.cashAmount === null ? null : formatRupiah(prize.cashAmount, "IDR", language),
    prize.isCertificate ? words.certificate : null,
  ].filter((part) => part !== null);
  const parts = [
    showsCabang ? prize.cabangTitle : null,
    prize.rankLabel,
    prize.title,
    given.join(words.prizePartsJoiner) || null,
    prize.description,
  ];
  return parts.filter((part) => part !== null && part !== "").join(" · ");
};

function DraftPrizes({ draft }: { draft: HostCheckDraft }) {
  const language = useLanguage();
  if (draft.prizes.length === 0) return <EmptyValue />;
  const showsCabang = draft.cabang.length > 1;
  return (
    <ul className="stack-xs">
      {draft.prizes.map((prize, index) => (
        <li key={index}>{prizeLineOf(prize, showsCabang, language)}</li>
      ))}
    </ul>
  );
}

// The documents asked from entrants, with from whom on a team when the draft takes teams.
function DraftDocuments({ draft }: { draft: HostCheckDraft }) {
  const { documentScopes } = useWords(HOST_CHECK_QUEUE_WORDS);
  if (draft.requiredDocuments.length === 0) return <EmptyValue />;
  const takesTeams = draft.cabang.some(
    (cabang) => cabang.mode === "team" || cabang.mode === "both",
  );
  return (
    <ul className="stack-xs">
      {draft.requiredDocuments.map((document, index) => (
        <li key={index}>
          {[document.title, takesTeams ? documentScopes[document.scope] : null, document.note]
            .filter((part) => part !== null && part !== "")
            .join(" · ")}
        </li>
      ))}
    </ul>
  );
}

function DraftPosters({ draft }: { draft: HostCheckDraft }) {
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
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
              alt={words.posterName(draft.title, image.position + 1)}
              loading="lazy"
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const textOrEmptyValue = (text: string) => (text ? text : <EmptyValue />);

const hostRowsOf = (item: HostCheckQueueItem, language: AppLanguage) => {
  const { facts } = hostCheckWordsIn(language);
  const { host, draft } = item;
  const locationLabel = getCompetitionLocationLabel(draft.location, language);
  const location = [locationLabel, draft.locationCity].filter(Boolean).join(" · ");
  return [
    { label: facts.name, value: textOrEmptyValue(host.fullName) },
    { label: facts.phone, value: textOrEmptyValue(host.mobileNumber) },
    { label: facts.signInEmail, value: textOrEmptyValue(host.email) },
    { label: facts.contacts, value: <DraftContacts draft={draft} /> },
    { label: facts.location, value: textOrEmptyValue(location) },
  ];
};

const scheduleStepsOf = (draft: HostCheckDraft, language: AppLanguage) => {
  const { schedule } = hostCheckWordsIn(language);
  return [
    { label: schedule.registrationOpens, value: draft.registrationStartAt },
    { label: schedule.registrationCloses, value: draft.registrationEndAt },
    { label: schedule.eventStarts, value: draft.eventStartAt },
    { label: schedule.eventEnds, value: draft.eventEndAt },
    { label: schedule.results, value: draft.resultAnnouncementAt },
  ];
};

// An approval clears a staff trust removal, so staff see the removal and its reason before they
// decide.
function TrustRemovedNote({ removedAt, reason }: { removedAt: string; reason: string | null }) {
  const words = useWords(HOST_CHECK_QUEUE_WORDS).trustRemoved;
  return (
    <Feedback tone="warning">
      <p>
        {words.beforeDate} <LocalDate value={removedAt} format="longDate" />
        {words.afterDate}
      </p>
      {reason !== null ? <p>{words.reason(reason)}</p> : null}
    </Feedback>
  );
}

type RemovedHostMatch = NonNullable<HostCheckQueueItem["removedHostMatch"]>;

// The words before the removal date, by what this account shares with the removed one.
const removedHostMatchLeadOf = (
  matchedBy: RemovedHostMatch["matchedBy"],
  language: AppLanguage,
): string => {
  const leads = hostCheckWordsIn(language).removedHostMatchLead;
  const byEmail = matchedBy.includes("email");
  const byPhone = matchedBy.includes("phone");
  if (byEmail && byPhone) return leads.emailAndPhone;
  if (byEmail) return leads.email;
  return leads.phone;
};

// Staff see that this person shares an email or phone with a host whose trust staff removed, and
// when, before they decide. The other account is never named.
function RemovedHostMatchNote({ match }: { match: RemovedHostMatch }) {
  const language = useLanguage();
  return (
    <Feedback tone="warning">
      <p>
        {removedHostMatchLeadOf(match.matchedBy, language)}{" "}
        <LocalDate value={match.removedAt} format="longDate" />.
      </p>
    </Feedback>
  );
}

function EarlierTurnDownLine({ turnDown }: { turnDown: EarlierTurnDown }) {
  const language = useLanguage();
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
  const guidelineText = guidelineTextIn(turnDown.guidelineItem, language);
  return (
    <li>
      {words.turnedDownLead}
      <LocalDate value={turnDown.reviewedAt ?? ""} format="longDate" />
      {`: ${guidelineText} ${turnDown.note ?? ""}`}
    </li>
  );
}

function EarlierTurnDowns({ turnDowns }: { turnDowns: EarlierTurnDown[] }) {
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
  return (
    <div className="stack-xs">
      <h3>{words.earlierTurnDownsHeading}</h3>
      <ul className="stack-xs muted-copy">
        {turnDowns.map((turnDown, index) => (
          <EarlierTurnDownLine key={index} turnDown={turnDown} />
        ))}
      </ul>
    </div>
  );
}

function HostCheckMain({ item, now }: { item: HostCheckQueueItem; now: Date }) {
  const language = useLanguage();
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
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
        rows={hostRowsOf(item, language)}
        layout="stacked"
        className="queue-card-facts queue-card-facts-wide"
      />
      {showsCabangList(item.draft.cabang) ? (
        <DetailList
          rows={[
            { label: words.branchesLabel, value: <DraftCabangList cabang={item.draft.cabang} /> },
          ]}
          layout="stacked"
        />
      ) : null}
      <ScheduleTimeline steps={scheduleStepsOf(item.draft, language)} now={now} />
      <DetailList
        rows={[
          { label: words.slugLabel, value: item.draft.slug },
          {
            label: words.eligibilityLabel,
            value: <DraftEligibility note={item.draft.eligibilityNote} />,
          },
          {
            label: words.guidebookLabel,
            value: <DraftGuidebook address={item.draft.guidebookUrl} />,
          },
          { label: words.stagesLabel, value: <DraftStages stages={item.draft.stages} /> },
        ]}
        layout="stacked"
        className="queue-card-facts"
      />
      <DetailList
        rows={[
          { label: words.prizesLabel, value: <DraftPrizes draft={item.draft} /> },
          { label: words.documentsLabel, value: <DraftDocuments draft={item.draft} /> },
          { label: words.posterLabel, value: <DraftPosters draft={item.draft} /> },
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
  const language = useLanguage();
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
  const waitingDays = waitingDaysOf(item.submittedAt, now);
  return (
    <>
      <WaitingBadge
        overdue={item.overdue}
        label={waitingLabelOf(item.overdue, waitingDays, language)}
      />
      <p>
        {words.sentLead}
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
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={onTurnDown}>
        {words.turnDownButton}
      </Button>
      <Button type="button" size="sm" leadingIcon={<Icon name="check" />} onClick={onApprove}>
        {words.approveButton}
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
  const language = useLanguage();
  return (
    <QueueCard
      title={item.draft.title}
      meta={metaLineOf(item.draft, language)}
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
const turnDownConsequenceOf = (item: HostCheckQueueItem, language: AppLanguage): string => {
  const { turnDown } = hostCheckWordsIn(language);
  return turnDown.consequence(item.draft.title, item.host.fullName);
};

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
  const language = useLanguage();
  const words = useWords(HOST_CHECK_QUEUE_WORDS).turnDown;
  const [guidelineItem, setGuidelineItem] = useState("");
  const [note, setNote] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedNote = note.trim();
  const showsGuidelineError = hasTriedToSubmit && guidelineItem === "";
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;
  const languageNoteId = useStaffTextLanguageNoteId();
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
          {words.guidelineLabel}
        </FormLabel>
        <SelectField
          id="host-check-guideline"
          label={words.guidelineLabel}
          required
          options={guidelineOptionsIn(language)}
          value={guidelineItem}
          onChange={setGuidelineItem}
          aria-invalid={showsGuidelineError}
          aria-describedby={showsGuidelineError ? "host-check-guideline-error" : undefined}
        />
        {showsGuidelineError ? (
          <FormError id="host-check-guideline-error">{words.guidelineMissing}</FormError>
        ) : null}
      </FormField>
      <FormField>
        <FormLabel htmlFor="host-check-note" required>
          {words.noteLabel}
        </FormLabel>
        <FormTextareaWithLimit
          id="host-check-note"
          value={note}
          maxLength={TURN_DOWN_NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? words.noteMissing : undefined}
          onChange={(event) => setNote(event.target.value)}
          aria-describedby={languageNoteId}
        />
        <StaffTextLanguageNote id={languageNoteId} />
      </FormField>
    </form>
  );
}

// The staff host check queue: open checks on live drafts, oldest first, each approved or turned
// down through the decision route.
export function HostCheckQueue() {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(HOST_CHECK_QUEUE_WORDS);
  const loadingName = useWords(UI_WORDS).loadingNames.organizerChecks;
  // The loader reads the language from here, so a change of language does not load the queue again.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, pageSize, pagingPropsFor } = useServerPagedRows(
    QUEUE_PAGE_SIZE,
    queue.status === "ready" ? queue.total : null,
  );
  const queueUrl = `${QUEUE_URL}?${new URLSearchParams(queuePageParamsOf(page, pageSize))}`;

  // Reads one page of the queue, or answers null after a toast. It sets no state, so the mount
  // effect and the reload can both await it.
  const fetchHostChecks = useCallback(async (): Promise<HostCheckPage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        const message = hostCheckWordsIn(languageRef.current).loadFailed;
        addToast({ type: "error", message });
        return null;
      }
      const payload = (await response.json()) as {
        hostChecks: HostCheckQueueItem[];
        total?: number;
      };
      return { items: payload.hostChecks, total: payload.total ?? payload.hostChecks.length };
    } catch {
      const message = hostCheckWordsIn(languageRef.current).loadConnectionFailed;
      addToast({ type: "error", message });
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
      const fallback = body.decision === "approve" ? words.approveFallback : words.turnDownFallback;
      try {
        const response = await fetch(`${QUEUE_URL}/${encodeURIComponent(checkId)}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!response.ok) {
          return { ok: false, message: await decisionRefusalOf(response, fallback, language) };
        }
        const payload = (await response.json()) as { hostCheck: HostCheckDecisionAnswer };
        const message = decisionSuccessMessageOf(body, payload.hostCheck, language);
        addToast({ type: "success", message });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: words.requestNotSent };
      }
    },
    [addToast, reload, language, words],
  );

  const confirmApprove = (item: HostCheckQueueItem) => {
    openModal({
      title: words.approval.title,
      body: words.approval.body(item.draft.title),
      alert: true,
      actions: [
        { label: words.approval.dismissButton },
        {
          label: words.approval.confirmButton,
          variant: "primary",
          onClick: () => requestDecision(item.id, APPROVE_BODY),
        },
      ],
    });
  };

  const openTurnDown = (item: HostCheckQueueItem) => {
    openModal({
      title: words.turnDown.title,
      wide: true,
      formId: TURN_DOWN_FORM_ID,
      body: (
        <TurnDownForm
          consequence={turnDownConsequenceOf(item, language)}
          onSubmit={(guidelineItem, note) =>
            requestDecision(item.id, { decision: "turn_down", guidelineItem, note })
          }
        />
      ),
      actions: [
        { label: words.turnDown.dismissButton },
        { label: words.turnDown.confirmButton, variant: "primary" },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label={loadingName}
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
        title={words.failedTitle}
        description={words.failedDescription}
        action={{ label: words.reloadButton, onSelect: () => void reload() }}
      />
    );
  }

  if (queue.items.length === 0) {
    return (
      <EmptyState
        kind="queue-clear"
        title={words.emptyTitle}
        description={words.emptyDescription}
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
        label={words.pagingName}
        className="card-list-paging"
        {...pagingPropsFor(queue.items.length)}
      />
    </div>
  );
}
