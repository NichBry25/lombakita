"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  ButtonLink,
  Card,
  CheckboxField,
  DetailList,
  EmptyState,
  FormField,
  FormHelp,
  FormLabel,
  FormTextareaWithLimit,
  FormError,
  SelectField,
  Skeleton,
  focusFirstInvalidField,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { errorMessageFor, NETWORK_ERROR_MESSAGE } from "@/lib/errors/error-copy";
import { MAX_REPOST_DESCRIPTION_LENGTH } from "@/lib/reposts/repost-limits";
import { TAKEDOWN_KIND_LINES } from "@/lib/reposts/takedown-kind-lines";
import { TablePaging, useServerPagedRows } from "@/components/dashboard/table-parts";
import { queuePageCountOf, queuePageParamsOf, QUEUE_PAGE_SIZE } from "@/lib/pagination/queue-page";

// The queue as its route answers it. JSON carries the dates as ISO strings.
type RepostChannel = "hosted" | "staff_repost" | "manual_repost";

type TakedownQueueContact = { id: string; name: string; roleLabel: string | null };

export type TakedownQueueRequest = {
  id: string;
  competitionId: string;
  title: string;
  publicPath: string;
  channel: RepostChannel;
  scope: "whole_listing" | "own_contact_only";
  requesterEmail: string;
  reason: string;
  createdAt: string;
  contact: TakedownQueueContact | null;
  contactChoices: TakedownQueueContact[];
  repostContent: {
    images: { id: string; position: number; previewUrl: string | null }[];
    description: string;
    categories: { id: string; title: string; description: string | null }[];
  } | null;
};

export type TakedownQueueRepost = {
  competitionId: string;
  title: string;
  channel: RepostChannel;
  takenDownKind: "organizer_request" | "staff" | "poster";
  takenDownAt: string;
  linksReleasedAt: string | null;
  takenDownByClaim: boolean;
};

export type TakedownQueueItems = {
  requests: TakedownQueueRequest[];
  takenDown: TakedownQueueRepost[];
};

type QueueState =
  | { status: "loading" }
  | { status: "failed" }
  // url is the read the entries came from, so a page still on its way is not taken for this one.
  | { status: "ready"; items: TakedownQueueItems; total: number; url: string };

type TakedownQueuePage = { items: TakedownQueueItems; total: number };

type DecisionRequest = {
  url: string;
  body?: unknown;
  successMessage: string;
  fallback: string;
};

const QUEUE_URL = "/api/platform-ops/reposts/takedown-requests";
const REPOSTS_URL = "/api/platform-ops/reposts";

const NOTE_MAX_LENGTH = 1000;

const TAKEDOWN_FORM_ID = "repost-takedown-form";
const REMOVE_CONTACT_FORM_ID = "repost-remove-contact-form";
const DISMISS_FORM_ID = "repost-dismiss-form";
const NOTE_FIELD_ID = "repost-decision-note";

const QUEUE_LOAD_FALLBACK = "Gagal memuat antrean penurunan.";
const QUEUE_LOAD_NETWORK_MESSAGE = "Gagal memuat antrean karena gangguan koneksi.";
const REQUESTS_HEADING = "Permintaan penurunan";
const TAKEN_DOWN_HEADING = "Repost yang diturunkan";
const NO_REQUESTS_MESSAGE = "Tidak ada permintaan penurunan yang menunggu.";
const NO_TAKEN_DOWN_MESSAGE = "Belum ada repost yang diturunkan.";
const CONTACT_CHANGED_LINE = "Kontak sudah berubah";
const NOTE_MISSING_MESSAGE = "Isi catatan, maksimal 1000 karakter.";
const CONTACT_CHOICE_FIELD_ID = "repost-contact-choice";
const CONTACT_CHOICE_ERROR_ID = "repost-contact-choice-error";
const CONTACT_CHOICE_LABEL = "Kontak yang dihapus";
const CONTACT_CHOICE_HELP =
  "Kontak yang diminta sudah berubah sejak permintaan dikirim. Pilih kontak yang harus dihapus.";
const CONTACT_CHOICE_MISSING_MESSAGE = "Pilih kontak yang dihapus.";
const RELEASE_LINKS_HELP =
  "Tautan pendaftaran dan unggahan asli bisa dipakai lagi, misalnya oleh penyelenggara yang ingin memposting lomba ini sendiri.";

const SCOPE_LINES = {
  whole_listing: "Seluruh repost",
  own_contact_only: "Satu kontak",
} as const;

const CHANNEL_LINES: Record<RepostChannel, string> = {
  hosted: "Dikelola di Lombakita",
  staff_repost: "Repost staf",
  manual_repost: "Repost pengunggah",
};

const TAKEDOWN_SENTENCE =
  "Repost keluar dari daftar, halaman dan pencarian. Semua kontaknya dihapus dan semua permintaan yang masih terbuka untuk repost ini ditutup.";
const REMOVE_CONTACT_SENTENCE =
  "Hanya kontak yang diminta yang dihapus. Gambar dan deskripsi bisa dikoreksi di sini dan menjadi tugas staf dari sekarang, pengunggah tidak bisa mengubahnya lagi.";
const DISMISS_SENTENCE = "Permintaan ini ditutup tanpa mengubah repost.";
const RELEASE_LINKS_SENTENCE =
  "Tautan repost ini bisa dipakai lagi oleh repost lain. Tindakan ini tidak mengembalikan repost.";
const RESTORE_SENTENCE =
  "Repost tayang lagi di daftar dan pencarian. Kontaknya sudah dihapus dan tidak kembali.";

const TAKEN_DOWN_MESSAGE = "Repost diturunkan.";
const CONTACT_REMOVED_MESSAGE = "Kontak dihapus.";
const DISMISSED_MESSAGE = "Permintaan ditolak.";
const LINKS_RELEASED_MESSAGE = "Tautan dibebaskan.";
const RESTORED_MESSAGE = "Repost dipulihkan.";

const DECISION_FALLBACK = {
  takeDown: "Repost gagal diturunkan. Coba lagi.",
  removeContact: "Kontak gagal dihapus. Coba lagi.",
  dismiss: "Permintaan gagal ditolak. Coba lagi.",
  releaseLinks: "Tautan gagal dibebaskan. Coba lagi.",
  restore: "Repost gagal dipulihkan. Coba lagi.",
} as const;

const RELOAD_HINT = "Muat ulang halaman untuk melihat antrean terbaru.";

// The refusals of the decision routes in the operator's words. The operator actor's codes are
// copied because src/server/platform-ops/operator-actor.ts loads the database client and this is a
// client component.
export const TAKEDOWN_DECISION_ERROR_COPY: Partial<Record<string, string>> = {
  repost_not_found: `Repost atau permintaan tidak ditemukan. ${RELOAD_HINT}`,
  repost_invalid_value: NOTE_MISSING_MESSAGE,
  repost_request_not_open: `Permintaan ini sudah diputuskan. ${RELOAD_HINT}`,
  repost_already_taken_down: `Repost ini sudah diturunkan. ${RELOAD_HINT}`,
  repost_contact_changed: `Kontak sudah berubah. ${RELOAD_HINT}`,
  repost_image_not_found: `Gambar tidak ditemukan. ${RELOAD_HINT}`,
  repost_not_taken_down: `Repost ini belum diturunkan. ${RELOAD_HINT}`,
  repost_not_restorable: "Repost ini tidak bisa dipulihkan.",
  repost_link_exists:
    "Tautan repost ini sudah dipakai repost lain, jadi repost tidak bisa tayang lagi.",
  operator_actor_conflicted:
    "Anda tidak bisa memutuskan repost ini karena Anda terkait dengan institusinya. Panggil staf lain.",
  operator_actor_is_target: "Akun ini tidak bisa memutuskan repost yang diunggahnya sendiri.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
};

const queueStateOf = (loaded: TakedownQueuePage | null, url: string): QueueState => {
  if (loaded === null) return { status: "failed" };
  return { status: "ready", ...loaded, url };
};

// repost_link_removed has one of four sentences, chosen by the server at the refusal, so it is
// shown as the server wrote it.
export const refusalOfDecisionResponse = async (
  response: Response,
  surfaceCopy: Partial<Record<string, string>>,
  fallback: string,
): Promise<string> => {
  const payload = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string };
  } | null;
  const code = payload?.error?.code;
  if (code === "repost_link_removed") return payload?.error?.message ?? fallback;
  return errorMessageFor(code, surfaceCopy, fallback);
};

const decisionRefusalOf = (response: Response, fallback: string): Promise<string> =>
  refusalOfDecisionResponse(response, TAKEDOWN_DECISION_ERROR_COPY, fallback);

// A refused submit moves focus to the first field it marks, after the render that marks it.
export const useFocusOnRefusedSubmit = () => {
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);
  const requestErrorFocus = () => setErrorFocusRequest((request) => request + 1);
  return { formRef, requestErrorFocus };
};

type TakedownNoteFormProps = {
  formId: string;
  sentence: string;
  onSubmit: (note: string, releaseLinks: boolean) => Promise<ModalOutcome>;
  // When set, the form has no "Bebaskan tautan" box and shows this line in its place.
  fixedLinksHelp?: string;
};

// The pop-up footer submits this form. A missing note shows its field error and sends nothing. The
// repost takedown of the report queue uses this form too.
export function RepostTakedownNoteForm({
  formId,
  sentence,
  onSubmit,
  fixedLinksHelp,
}: TakedownNoteFormProps) {
  const runModalTask = useModalTask();
  const [note, setNote] = useState("");
  const [releaseLinks, setReleaseLinks] = useState(false);
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const trimmedNote = note.trim();
  const showsNoteError = hasTriedToSubmit && trimmedNote.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedNote.length === 0) {
      requestErrorFocus();
      return;
    }
    void runModalTask(() => onSubmit(trimmedNote, releaseLinks));
  };

  return (
    <form id={formId} ref={formRef} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID} required>
          Catatan
        </FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={4}
          error={showsNoteError ? NOTE_MISSING_MESSAGE : undefined}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
      {fixedLinksHelp === undefined ? (
        <FormField>
          <CheckboxField
            checked={releaseLinks}
            onChange={(event) => setReleaseLinks(event.target.checked)}
          >
            Bebaskan tautan
          </CheckboxField>
          <FormHelp>{RELEASE_LINKS_HELP}</FormHelp>
        </FormField>
      ) : (
        <FormHelp>{fixedLinksHelp}</FormHelp>
      )}
    </form>
  );
}

type OptionalNoteFormProps = {
  formId: string;
  sentence: string;
  onSubmit: (note: string | null) => Promise<ModalOutcome>;
};

export function OptionalNoteForm({ formId, sentence, onSubmit }: OptionalNoteFormProps) {
  const runModalTask = useModalTask();
  const [note, setNote] = useState("");

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedNote = note.trim();
    void runModalTask(() => onSubmit(trimmedNote === "" ? null : trimmedNote));
  };

  return (
    <form id={formId} noValidate onSubmit={submit} className="stack-md">
      <p>{sentence}</p>
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID}>Catatan</FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={4}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

type RemoveContactEdit = {
  note: string | null;
  contactId?: string;
  removeImageIds: string[];
  description?: string;
  categoryDescriptions: Record<string, string>;
};

type RemoveContactFormProps = {
  content: NonNullable<TakedownQueueRequest["repostContent"]>;
  contactChoices: TakedownQueueContact[];
  onSubmit: (edit: RemoveContactEdit) => Promise<ModalOutcome>;
};

const contactLineOf = ({ name, roleLabel }: TakedownQueueContact): string =>
  roleLabel === null ? name : `${name} · ${roleLabel}`;

const changedCategoryDescriptions = (
  categories: NonNullable<TakedownQueueRequest["repostContent"]>["categories"],
  edited: Record<string, string>,
): Record<string, string> => {
  const changed: Record<string, string> = {};
  for (const category of categories) {
    const stored = category.description ?? "";
    const next = edited[category.id] ?? stored;
    if (next !== stored) changed[category.id] = next;
  }
  return changed;
};

// The pop-up footer submits this form. It sends only what staff changed, so an untouched
// description is never written again. When the request's own contact is gone, staff must pick the
// contact to delete from the contacts the repost has now.
function RemoveContactForm({ content, contactChoices, onSubmit }: RemoveContactFormProps) {
  const runModalTask = useModalTask();
  const { formRef, requestErrorFocus } = useFocusOnRefusedSubmit();
  const [chosenContactId, setChosenContactId] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const mustChooseContact = contactChoices.length > 0;
  const showsContactError = hasTriedToSubmit && mustChooseContact && chosenContactId === "";
  const [note, setNote] = useState("");
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([]);
  const [description, setDescription] = useState(content.description);
  const [categoryDescriptions, setCategoryDescriptions] = useState<Record<string, string>>({});

  const toggleImage = (imageId: string, isRemoved: boolean) =>
    setRemovedImageIds((current) =>
      isRemoved ? [...current, imageId] : current.filter((id) => id !== imageId),
    );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (mustChooseContact && chosenContactId === "") {
      requestErrorFocus();
      return;
    }
    const trimmedNote = note.trim();
    const edit: RemoveContactEdit = {
      note: trimmedNote === "" ? null : trimmedNote,
      removeImageIds: removedImageIds,
      categoryDescriptions: changedCategoryDescriptions(content.categories, categoryDescriptions),
    };
    if (mustChooseContact) edit.contactId = chosenContactId;
    if (description !== content.description) edit.description = description;
    void runModalTask(() => onSubmit(edit));
  };

  return (
    <form
      id={REMOVE_CONTACT_FORM_ID}
      ref={formRef}
      noValidate
      onSubmit={submit}
      className="stack-md"
    >
      <p>{REMOVE_CONTACT_SENTENCE}</p>
      {mustChooseContact ? (
        <FormField>
          <FormLabel htmlFor={CONTACT_CHOICE_FIELD_ID} required>
            {CONTACT_CHOICE_LABEL}
          </FormLabel>
          <SelectField
            id={CONTACT_CHOICE_FIELD_ID}
            label={CONTACT_CHOICE_LABEL}
            required
            options={contactChoices.map((contact) => ({
              value: contact.id,
              label: contactLineOf(contact),
            }))}
            value={chosenContactId}
            onChange={setChosenContactId}
            aria-invalid={showsContactError ? true : undefined}
            aria-describedby={showsContactError ? CONTACT_CHOICE_ERROR_ID : undefined}
          />
          {showsContactError ? (
            <FormError id={CONTACT_CHOICE_ERROR_ID}>{CONTACT_CHOICE_MISSING_MESSAGE}</FormError>
          ) : (
            <FormHelp>{CONTACT_CHOICE_HELP}</FormHelp>
          )}
        </FormField>
      ) : null}
      {content.images.length === 0 ? null : (
        <ul className="stack-sm">
          {content.images.map((image) => (
            <li key={image.id} className="stack-xs">
              {image.previewUrl === null ? null : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={image.previewUrl} alt={`Gambar ${image.position + 1}`} />
              )}
              <CheckboxField
                checked={removedImageIds.includes(image.id)}
                onChange={(event) => toggleImage(image.id, event.target.checked)}
              >
                {`Hapus gambar ${image.position + 1}`}
              </CheckboxField>
            </li>
          ))}
        </ul>
      )}
      <FormField>
        <FormLabel htmlFor="repost-lomba-description">Deskripsi lomba</FormLabel>
        <FormTextareaWithLimit
          id="repost-lomba-description"
          value={description}
          maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
          rows={4}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
      {content.categories.map((category) => (
        <FormField key={category.id}>
          <FormLabel htmlFor={`repost-category-${category.id}`}>
            {content.categories.length === 1
              ? "Deskripsi singkat"
              : `Deskripsi cabang: ${category.title}`}
          </FormLabel>
          <FormTextareaWithLimit
            id={`repost-category-${category.id}`}
            value={categoryDescriptions[category.id] ?? category.description ?? ""}
            maxLength={MAX_REPOST_DESCRIPTION_LENGTH}
            rows={3}
            onChange={(event) =>
              setCategoryDescriptions((current) => ({
                ...current,
                [category.id]: event.target.value,
              }))
            }
          />
        </FormField>
      ))}
      <FormField>
        <FormLabel htmlFor={NOTE_FIELD_ID}>Catatan</FormLabel>
        <FormTextareaWithLimit
          id={NOTE_FIELD_ID}
          value={note}
          maxLength={NOTE_MAX_LENGTH}
          rows={3}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </form>
  );
}

function RequestHeading({ request }: { request: TakedownQueueRequest }) {
  return (
    <div className="section-heading">
      <div>
        <h3>
          <a href={request.publicPath} target="_blank" rel="noopener noreferrer">
            {request.title}
          </a>
        </h3>
        <p className="muted-copy">{CHANNEL_LINES[request.channel]}</p>
      </div>
    </div>
  );
}

function ContactValue({ request }: { request: TakedownQueueRequest }) {
  if (request.contact === null) return <>{CONTACT_CHANGED_LINE}</>;
  return <>{contactLineOf(request.contact)}</>;
}

function RequestCard({
  request,
  onTakeDown,
  onRemoveContact,
  onDismiss,
}: {
  request: TakedownQueueRequest;
  onTakeDown: () => void;
  onRemoveContact: () => void;
  onDismiss: () => void;
}) {
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Yang diminta", value: SCOPE_LINES[request.scope] },
    { label: "Email pemohon", value: request.requesterEmail },
    { label: "Alasan", value: request.reason },
    { label: "Dikirim", value: <LocalDate value={request.createdAt} format="shortDate" /> },
  ];
  if (request.scope === "own_contact_only") {
    rows.splice(1, 0, { label: "Kontak", value: <ContactValue request={request} /> });
  }
  const hasContactToRemove = request.contact !== null || request.contactChoices.length > 0;
  const canRemoveContact = request.scope === "own_contact_only" && hasContactToRemove;
  return (
    <Card as="li" className="content-section stack-md">
      <RequestHeading request={request} />
      <DetailList rows={rows} />
      <div className="record-actions">
        <Button type="button" variant="outline" tone="danger" size="sm" onClick={onTakeDown}>
          Turunkan repost
        </Button>
        {canRemoveContact ? (
          <Button type="button" variant="outline" tone="danger" size="sm" onClick={onRemoveContact}>
            Hapus kontak
          </Button>
        ) : null}
        <Button type="button" variant="outline" size="sm" onClick={onDismiss}>
          Tolak
        </Button>
        {request.channel === "staff_repost" ? (
          <ButtonLink href={`/admin/reposts/${request.competitionId}`} variant="link" size="sm">
            Buka repost
          </ButtonLink>
        ) : null}
      </div>
    </Card>
  );
}

function TakenDownCard({
  repost,
  onReleaseLinks,
  onRestore,
}: {
  repost: TakedownQueueRepost;
  onReleaseLinks: () => void;
  onRestore: () => void;
}) {
  const rows: { label: string; value: ReactNode }[] = [
    { label: "Diturunkan", value: TAKEDOWN_KIND_LINES[repost.takenDownKind] },
    { label: "Tanggal", value: <LocalDate value={repost.takenDownAt} format="shortDate" /> },
  ];
  if (repost.linksReleasedAt !== null) {
    rows.push({
      label: "Tautan dibebaskan",
      value: <LocalDate value={repost.linksReleasedAt} format="shortDate" />,
    });
  }
  const canReleaseLinks = repost.linksReleasedAt === null;
  const canRestore = repost.takenDownKind === "staff" || repost.takenDownByClaim;
  return (
    <Card as="li" className="content-section stack-md">
      <div className="section-heading">
        <div>
          <h3>{repost.title}</h3>
          <p className="muted-copy">{CHANNEL_LINES[repost.channel]}</p>
        </div>
      </div>
      <DetailList rows={rows} />
      {canReleaseLinks || canRestore ? (
        <div className="record-actions record-actions-end">
          {canReleaseLinks ? (
            <Button type="button" variant="outline" size="sm" onClick={onReleaseLinks}>
              Bebaskan tautan
            </Button>
          ) : null}
          {canRestore ? (
            <Button type="button" variant="outline" size="sm" onClick={onRestore}>
              Pulihkan
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}

function QueueSection({
  title,
  emptySentence,
  isEmpty,
  children,
}: {
  title: string;
  emptySentence: string;
  isEmpty: boolean;
  children: ReactNode;
}) {
  return (
    <section className="stack-md">
      <h2>{title}</h2>
      {isEmpty ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title="Antrean sudah bersih"
          description={emptySentence}
        />
      ) : (
        <ul className="stack-md">{children}</ul>
      )}
    </section>
  );
}

const requestUrlOf = (requestId: string): string => `${QUEUE_URL}/${encodeURIComponent(requestId)}`;

const repostUrlOf = (competitionId: string, route: string): string =>
  `${REPOSTS_URL}/${encodeURIComponent(competitionId)}/${route}`;

// The staff Penurunan tab: open takedown requests and the reposts that are taken down, each decided
// through its own route.
// The two lists of the Penurunan queue, each on its own page.
export type RepostTakedownQueueSection = "requests" | "takenDown";

export function RepostTakedownQueue({ section }: { section?: RepostTakedownQueueSection } = {}) {
  const { addToast } = useToast();
  const { openModal } = useModal();
  const [queue, setQueue] = useState<QueueState>({ status: "loading" });
  const { page, setPage, pageSize, changePageSize } = useServerPagedRows(QUEUE_PAGE_SIZE);
  const queueUrl =
    section === undefined
      ? QUEUE_URL
      : `${QUEUE_URL}?${new URLSearchParams({ section, ...queuePageParamsOf(page, pageSize) })}`;

  // Reads the queue, one page of one list when a section is shown, or answers null after a toast.
  const fetchQueue = useCallback(async (): Promise<TakedownQueuePage | null> => {
    try {
      const response = await fetch(queueUrl);
      if (!response.ok) {
        addToast({ type: "error", message: QUEUE_LOAD_FALLBACK });
        return null;
      }
      const payload = (await response.json()) as { queue: TakedownQueueItems; total?: number };
      return { items: payload.queue, total: payload.total ?? 0 };
    } catch {
      addToast({ type: "error", message: QUEUE_LOAD_NETWORK_MESSAGE });
      return null;
    }
  }, [addToast, queueUrl]);

  const reload = useCallback(async () => {
    setQueue({ status: "loading" });
    const loaded = await fetchQueue();
    setQueue(queueStateOf(loaded, queueUrl));
  }, [fetchQueue, queueUrl, setQueue]);

  useEffect(() => {
    let active = true;
    void fetchQueue().then((loaded) => {
      if (active) setQueue(queueStateOf(loaded, queueUrl));
    });
    return () => {
      active = false;
    };
  }, [fetchQueue, queueUrl]);

  const sendDecision = useCallback(
    async (decision: DecisionRequest): Promise<ModalOutcome> => {
      try {
        const response = await fetch(decision.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(decision.body ?? {}),
        });
        if (!response.ok) {
          return { ok: false, message: await decisionRefusalOf(response, decision.fallback) };
        }
        addToast({ type: "success", message: decision.successMessage });
        void reload();
        return { ok: true };
      } catch {
        return { ok: false, message: NETWORK_ERROR_MESSAGE };
      }
    },
    [addToast, reload],
  );

  const openTakeDown = (request: TakedownQueueRequest) => {
    openModal({
      title: "Turunkan repost ini?",
      wide: true,
      formId: TAKEDOWN_FORM_ID,
      body: (
        <RepostTakedownNoteForm
          formId={TAKEDOWN_FORM_ID}
          sentence={TAKEDOWN_SENTENCE}
          onSubmit={(note, releaseLinks) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "take_down", note, releaseLinks },
              successMessage: TAKEN_DOWN_MESSAGE,
              fallback: DECISION_FALLBACK.takeDown,
            })
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Turunkan repost", variant: "primary", tone: "danger" },
      ],
    });
  };

  const openRemoveContact = (request: TakedownQueueRequest) => {
    if (request.repostContent === null) return;
    openModal({
      title: "Hapus kontak ini?",
      wide: true,
      formId: REMOVE_CONTACT_FORM_ID,
      body: (
        <RemoveContactForm
          content={request.repostContent}
          contactChoices={request.contactChoices}
          onSubmit={(edit) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "remove_contact", ...edit },
              successMessage: CONTACT_REMOVED_MESSAGE,
              fallback: DECISION_FALLBACK.removeContact,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Hapus kontak", variant: "primary", tone: "danger" }],
    });
  };

  const openDismiss = (request: TakedownQueueRequest) => {
    openModal({
      title: "Tolak permintaan ini?",
      wide: true,
      formId: DISMISS_FORM_ID,
      body: (
        <OptionalNoteForm
          formId={DISMISS_FORM_ID}
          sentence={DISMISS_SENTENCE}
          onSubmit={(note) =>
            sendDecision({
              url: requestUrlOf(request.id),
              body: { action: "dismiss", note },
              successMessage: DISMISSED_MESSAGE,
              fallback: DECISION_FALLBACK.dismiss,
            })
          }
        />
      ),
      actions: [{ label: "Batal" }, { label: "Tolak", variant: "primary" }],
    });
  };

  const openReleaseLinks = (repost: TakedownQueueRepost) => {
    openModal({
      title: "Bebaskan tautan repost ini?",
      body: <p>{RELEASE_LINKS_SENTENCE}</p>,
      actions: [
        { label: "Batal" },
        {
          label: "Bebaskan tautan",
          variant: "primary",
          onClick: () =>
            sendDecision({
              url: repostUrlOf(repost.competitionId, "release-links"),
              successMessage: LINKS_RELEASED_MESSAGE,
              fallback: DECISION_FALLBACK.releaseLinks,
            }),
        },
      ],
    });
  };

  const openRestore = (repost: TakedownQueueRepost) => {
    openModal({
      title: "Pulihkan repost ini?",
      body: <p>{RESTORE_SENTENCE}</p>,
      actions: [
        { label: "Batal" },
        {
          label: "Pulihkan",
          variant: "primary",
          onClick: () =>
            sendDecision({
              url: repostUrlOf(repost.competitionId, "restore"),
              successMessage: RESTORED_MESSAGE,
              fallback: DECISION_FALLBACK.restore,
            }),
        },
      ],
    });
  };

  if (queue.status === "loading" || (queue.status === "ready" && queue.url !== queueUrl)) {
    return (
      <div
        className="content-section stack-sm"
        role="status"
        aria-busy="true"
        aria-label="Memuat antrean penurunan"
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

  const { requests, takenDown } = queue.items;
  // A decision can empty the last page of a list, so the list steps back to the page before it.
  const shownCount = section === undefined ? 1 : queue.items[section].length;
  if (shownCount === 0 && page > 1) {
    setPage(page - 1);
    return null;
  }
  // Without a section the queue shows every list, as a test of one card needs it.
  const shows = (list: RepostTakedownQueueSection): boolean =>
    section === undefined || section === list;

  return (
    <div className="stack-md">
      {shows("requests") ? (
        <QueueSection
          title={REQUESTS_HEADING}
          emptySentence={NO_REQUESTS_MESSAGE}
          isEmpty={requests.length === 0}
        >
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              onTakeDown={() => openTakeDown(request)}
              onRemoveContact={() => openRemoveContact(request)}
              onDismiss={() => openDismiss(request)}
            />
          ))}
        </QueueSection>
      ) : null}
      {shows("takenDown") ? (
        <QueueSection
          title={TAKEN_DOWN_HEADING}
          emptySentence={NO_TAKEN_DOWN_MESSAGE}
          isEmpty={takenDown.length === 0}
        >
          {takenDown.map((repost) => (
            <TakenDownCard
              key={repost.competitionId}
              repost={repost}
              onReleaseLinks={() => openReleaseLinks(repost)}
              onRestore={() => openRestore(repost)}
            />
          ))}
        </QueueSection>
      ) : null}
      {section === undefined ? null : (
        <TablePaging
          label="Halaman antrean penurunan"
          className="card-list-paging"
          firstIndex={(page - 1) * pageSize}
          shownCount={shownCount}
          total={queue.total}
          page={page}
          totalPages={queuePageCountOf(queue.total, pageSize)}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={changePageSize}
        />
      )}
    </div>
  );
}
