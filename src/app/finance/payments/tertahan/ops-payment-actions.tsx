"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  Button,
  DetailList,
  EmptyState,
  Feedback,
  FormError,
  FormField,
  FormLabel,
  FormTextarea,
  Icon,
} from "@/components/ui";
import { useModal, useModalTask, useToast, type ModalOutcome } from "@/components/ui/primitives";
import { LocalDate } from "@/components/ui/local-date";
import { asSentence, formatCurrencyCode } from "@/lib/finance/payment-display";
import { PROOF_STATUS_LABELS, PROOF_STATUS_TONES } from "@/lib/finance/proof-display";
import type { ManualPaymentProofStatus } from "@/lib/finance/payment-model";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { QueueCard } from "@/components/admin/queue-card";

const OPS_PAYMENT_ERROR_COPY: Partial<Record<string, string>> = {
  ops_reason_required: "Alasan wajib diisi.",
  manual_proof_not_voidable:
    "Bukti transfer ini tidak dapat dibatalkan lagi. Muat ulang halaman untuk melihat status terbaru.",
  operator_actor_is_target: "Anda tidak dapat menangani pembayaran yang Anda lakukan sendiri.",
  operator_actor_conflicted:
    "Anda tidak dapat mengambil tindakan atas institusi ini karena akun Anda pernah mengajukan verifikasi, diundang, atau menjadi anggota institusi tersebut.",
  operator_actor_not_found: "Akun Anda tidak ditemukan. Masuk lagi untuk melanjutkan.",
  operator_actor_not_platform_ops:
    "Akun Anda tidak lagi memiliki peran yang diperlukan untuk tindakan ini.",
  operator_actor_suspended: "Akun Anda sedang ditangguhkan oleh tim Lombakita.",
};

const OPS_REASON_FORM_ID = "ops-reason-form";

const VOID_PROOF_FALLBACK = "Bukti transfer gagal dibatalkan. Coba lagi.";

export type OpsProofView = {
  proofId: string;
  status: ManualPaymentProofStatus;
  submittedAt: string;
  attempt: number;
  owedAmount: number;
  currency: string;
  dueAt: string | null;
  payerDisplayName: string;
  sentByDisplayName: string;
  voidable: boolean;
};

export type OpsCompetitionView = {
  competitionId: string;
  title: string;
  institutionName: string;
  institutionSlug: string;
  slug: string;
  status: string;
  proofs: OpsProofView[];
};

export type OpsBarredProofView = {
  proofId: string;
  submittedAt: string;
  attempt: number;
  rejectionReason: string | null;
  owedAmount: number;
  currency: string;
  dueAt: string | null;
  payerDisplayName: string;
  sentByDisplayName: string;
  competitionTitle: string;
  institutionName: string;
  institutionSlug: string;
};

/**
 * The one control an operator has on a blocked payment: voiding a bukti transfer.
 *
 * THE VOID IS NOT GUARDED HERE BEYOND WHAT THE SERVICE ENFORCES. It is the only way to release a
 * transfer no organiser will rule on, so a gate here tighter than finance_ops itself would strand
 * the organiser and the payer the block protects. Voiding says nothing about the competition: it
 * releases the transfer, and the organiser then withdraws the competition themselves.
 */
export function OpsPaymentActions({
  competitions,
  barredProofs,
  searchedFor = null,
  clearSearchHref,
  blockedPager = null,
  barredPager = null,
}: {
  competitions: OpsCompetitionView[];
  barredProofs: OpsBarredProofView[];
  // The words the lists were narrowed to, or null when they show everything.
  searchedFor?: string | null;
  // The address with the search cleared and the rows of both lists kept.
  clearSearchHref: string;
  blockedPager?: ReactNode;
  barredPager?: ReactNode;
}) {
  const router = useRouter();
  const { addToast } = useToast();
  const { openModal } = useModal();

  // The reason pop-up shows the waiting and the failure, so this reports an outcome.
  const post = async (
    url: string,
    reason: string,
    successMessage: string,
    refusalFallback: string,
  ): Promise<ModalOutcome> => {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason }),
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        return {
          ok: false,
          message: errorMessageFor(payload?.error?.code, OPS_PAYMENT_ERROR_COPY, refusalFallback),
        };
      }

      addToast({ type: "success", message: successMessage });
      router.refresh();
      return { ok: true };
    } catch {
      return { ok: false, message: "Tindakan gagal disimpan karena gangguan koneksi." };
    }
  };

  const openVoid = (competition: OpsCompetitionView, proof: OpsProofView) => {
    openModal({
      title: "Batalkan bukti transfer?",
      wide: true,
      formId: OPS_REASON_FORM_ID,
      body: (
        <ReasonForm
          intro={`${proof.payerDisplayName} · ${formatCurrencyCode(proof.owedAmount, proof.currency)} · ${competition.title}`}
          // Both consequences, stated before the operator commits. The second is the one that is
          // easy to forget: a void releases the DEC-0132 block, so the organiser can then unpublish
          // this competition themselves.
          warning="Bukti transfer ini akan dibatalkan tanpa keputusan apa pun mengenai dananya, dan peserta dapat mengirim bukti baru. Tidak ada catatan keuangan yang ditulis. Tindakan ini juga membuka kembali blokir penarikan lomba bagi penyelenggara."
          placeholder="Contoh: bukti transfer milik peserta lain, diunggah ke pendaftaran yang keliru."
          onSubmit={(reason) =>
            post(
              `/api/finance-ops/payment-proofs/${proof.proofId}/void`,
              reason,
              "Bukti transfer dibatalkan.",
              VOID_PROOF_FALLBACK,
            )
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Batalkan bukti transfer", variant: "primary", tone: "danger" },
      ],
    });
  };

  // The same dialog and the same endpoint as a pending void. Only the warning differs, because
  // what this one releases is a person rather than a competition.
  const openBarredVoid = (proof: OpsBarredProofView) => {
    openModal({
      title: "Batalkan bukti transfer?",
      wide: true,
      formId: OPS_REASON_FORM_ID,
      body: (
        <ReasonForm
          intro={`${proof.payerDisplayName} · ${formatCurrencyCode(proof.owedAmount, proof.currency)} · ${proof.competitionTitle}`}
          warning="Penyelenggara menolak bukti ini dan melarang pengiriman ulang, sehingga peserta tidak dapat berbuat apa pun. Membatalkannya membuka kembali kesempatan mengirim bukti baru sebelum batas waktu. Tidak ada catatan keuangan yang ditulis dan tidak ada keputusan atas dananya."
          placeholder="Contoh: peserta menghubungi dukungan dengan bukti transfer yang sah."
          onSubmit={(reason) =>
            post(
              `/api/finance-ops/payment-proofs/${proof.proofId}/void`,
              reason,
              "Bukti transfer dibatalkan.",
              VOID_PROOF_FALLBACK,
            )
          }
        />
      ),
      actions: [
        { label: "Batal" },
        { label: "Batalkan bukti transfer", variant: "primary", tone: "danger" },
      ],
    });
  };

  return (
    <>
      {competitions.length === 0 && searchedFor !== null ? (
        <EmptyState
          kind="no-match"
          size="compact"
          title="Tidak ada lomba tertahan yang cocok"
          description={`Tidak ada pembayaran tertahan untuk “${searchedFor}”.`}
          action={{ label: "Bersihkan filter", href: clearSearchHref }}
        />
      ) : null}
      {competitions.length === 0 && searchedFor === null ? (
        <EmptyState
          kind="queue-clear"
          size="compact"
          title="Tidak ada pembayaran yang tertahan"
          description="Pembayaran yang perlu ditinjau akan muncul di sini."
        />
      ) : null}
      {competitions.length > 0 ? (
        <>
          <ul className="ops-payment-groups">
            {competitions.map((competition) => (
              <BlockedCompetitionGroup
                key={competition.competitionId}
                competition={competition}
                onVoid={(proof) => openVoid(competition, proof)}
              />
            ))}
          </ul>
          {blockedPager}
        </>
      ) : null}

      {/* THE SECOND LIST, AND THE ONLY ROUTE TO IT. These proofs hold no competition open, so they
          never appear above, but their payers cannot resubmit, cannot cancel, and have no
          organiser control left to appeal to. Without this section an operator could release them
          only by knowing a proof id. */}
      {barredProofs.length > 0 && (
        <section className="content-section">
          <h2>Peserta yang tidak dapat mengirim ulang</h2>
          <p className="muted-copy">
            Penyelenggara menolak bukti transfer ini dan melarang pengiriman ulang. Hanya tim
            Lombakita yang dapat membuka kembali kesempatan itu sebelum batas waktu terlewat.
          </p>
          <ul className="record-list">
            {barredProofs.map((proof) => (
              <QueueCard
                key={proof.proofId}
                title={proof.payerDisplayName}
                meta={`${proof.institutionName} (${proof.institutionSlug}) · ${amountLineOf(proof)} · ${proof.competitionTitle}`}
                headerAside={<ProofFacts proof={proof} />}
                main={
                  proof.rejectionReason ? (
                    <Feedback tone="error">
                      {`Alasan penyelenggara: ${asSentence(proof.rejectionReason)}`}
                    </Feedback>
                  ) : null
                }
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    tone="danger"
                    size="sm"
                    onClick={() => openBarredVoid(proof)}
                  >
                    Batalkan bukti transfer
                  </Button>
                }
              />
            ))}
          </ul>
          {barredPager}
        </section>
      )}
    </>
  );
}

// One blocked competition and its transfer proofs. Staff can fold the proofs away to scan the
// competitions; every group starts open.
function BlockedCompetitionGroup({
  competition,
  onVoid,
}: {
  competition: OpsCompetitionView;
  onVoid: (proof: OpsProofView) => void;
}) {
  const [isOpen, setIsOpen] = useState(true);
  const proofListId = `ops-payment-proofs-${competition.competitionId}`;
  return (
    <li className="ops-payment-group">
      <div className="section-heading ops-payment-group-head">
        <div>
          <p>{competition.institutionName}</p>
          <p className="record-meta">{competition.institutionSlug}</p>
          <h3 className="ops-payment-group-title">{competition.title}</h3>
        </div>
        <div className="ops-payment-group-controls">
          {/* Both values must be tones the stylesheet defines; `warning` and `neutral` are not
            among them, and a badge carrying an undefined tone renders as an uncoloured pill
            with no dot rather than failing anywhere a reviewer would see it. */}
          <span
            className="status-badge"
            data-status={competition.status === "published" ? "open" : "closed"}
          >
            {competition.status === "published" ? "Terbit" : "Tidak terbit"}
          </span>
          <button
            type="button"
            className="ui-table-link ui-table-expand"
            aria-label={isOpen ? `Tutup ${competition.title}` : `Buka ${competition.title}`}
            aria-expanded={isOpen}
            aria-controls={proofListId}
            onClick={() => setIsOpen((current) => !current)}
          >
            <span>{isOpen ? "Tutup" : "Buka"}</span>
            <Icon name="chevron-down" size="sm" className="ui-table-chevron" />
          </button>
        </div>
      </div>
      <div id={proofListId} hidden={!isOpen}>
        <ul className="record-list">
          {competition.proofs.map((proof) => (
            <QueueCard
              key={proof.proofId}
              title={proof.payerDisplayName}
              meta={amountLineOf(proof)}
              headerAside={<ProofFacts proof={proof} />}
              status={
                <>
                  <span className="status-badge" data-status={PROOF_STATUS_TONES[proof.status]}>
                    {PROOF_STATUS_LABELS[proof.status]}
                  </span>
                  {/* WITHHELD, not disabled, on a verified proof. The void CAS accepts
                    only `pending_review`; a disabled button would advertise an action this
                    surface cannot perform and send the operator looking for the
                    permission to enable it. The sentence says what would have to happen
                    instead. */}
                  {proof.voidable ? null : (
                    <p>
                      Sudah diverifikasi penyelenggara. Pembatalan bukti tidak berlaku lagi. Koreksi
                      pembayaran yang sudah diverifikasi ditangani terpisah.
                    </p>
                  )}
                </>
              }
              actions={
                proof.voidable ? (
                  <Button
                    type="button"
                    variant="outline"
                    tone="danger"
                    size="sm"
                    onClick={() => onVoid(proof)}
                  >
                    Batalkan bukti transfer
                  </Button>
                ) : null
              }
            />
          ))}
        </ul>
      </div>
    </li>
  );
}

type ProofFactsSource = {
  sentByDisplayName: string;
  submittedAt: string;
  dueAt: string | null;
};

// The amount and, from the second try on, which try this is.
const amountLineOf = (proof: { owedAmount: number; currency: string; attempt: number }): string => {
  const amount = formatCurrencyCode(proof.owedAmount, proof.currency);
  if (proof.attempt === 0) return amount;
  return `${amount} · Percobaan ke-${proof.attempt + 1}`;
};

function ProofFacts({ proof }: { proof: ProofFactsSource }) {
  const rows = [
    { label: "Dikirim oleh", value: proof.sentByDisplayName },
    { label: "Dikirim", value: <LocalDate value={proof.submittedAt} format="shortDateTime" /> },
  ];
  if (proof.dueAt) {
    rows.push({
      label: "Batas waktu",
      value: <LocalDate value={proof.dueAt} format="shortDateTime" />,
    });
  }
  return <DetailList rows={rows} layout="stacked" className="queue-card-facts queue-card-pairs" />;
}

/**
 * A mandatory reason, and the consequence stated above the field.
 *
 * The reason is required by the service and refused server-side when blank; requiring it here as
 * well is what stops an operator discovering that by submitting. Every action on this surface
 * overrides a participant protection, and the reason is the only record of why.
 */
function ReasonForm({
  intro,
  warning,
  placeholder,
  onSubmit,
}: {
  intro: string;
  warning: string;
  placeholder: string;
  onSubmit: (reason: string) => Promise<ModalOutcome>;
}) {
  const runModalTask = useModalTask();
  const [reason, setReason] = useState("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const trimmedReason = reason.trim();
  const showsReasonError = hasTriedToSubmit && trimmedReason.length === 0;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setHasTriedToSubmit(true);
    if (trimmedReason.length === 0) return;
    void runModalTask(() => onSubmit(trimmedReason));
  };

  return (
    <form id={OPS_REASON_FORM_ID} noValidate onSubmit={submit} className="stack-md">
      <p>{intro}</p>
      <Feedback tone="warning">{warning}</Feedback>

      <FormField>
        <FormLabel htmlFor="ops-reason" required>
          Alasan
        </FormLabel>
        <FormTextarea
          id="ops-reason"
          value={reason}
          rows={3}
          onChange={(event) => setReason(event.target.value)}
          placeholder={placeholder}
          aria-invalid={showsReasonError ? true : undefined}
          aria-describedby={showsReasonError ? "ops-reason-error" : undefined}
        />
        {showsReasonError ? (
          <FormError id="ops-reason-error">{OPS_PAYMENT_ERROR_COPY.ops_reason_required}</FormError>
        ) : null}
      </FormField>
    </form>
  );
}
