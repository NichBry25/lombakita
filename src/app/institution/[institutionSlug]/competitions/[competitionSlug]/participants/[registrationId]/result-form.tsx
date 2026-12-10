"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import type { CompetitionResultStatus } from "@/server/db/schema";
import type { ResultErrorCode } from "@/server/participants/result-service";
import { useToast } from "@/components/ui/primitives";
import {
  Button,
  CheckboxField,
  FormInput,
  FormLabelText,
  FormTextarea,
  Icon,
} from "@/components/ui";
import { ENTRANT_RESULT_MESSAGE, OWN_RESULT_MESSAGE } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";

const RESULT_ERROR_MESSAGES: Partial<Record<ResultErrorCode, string>> = {
  result_registration_not_found: "Pendaftaran tidak ditemukan.",
  result_registration_cancelled:
    "Pendaftaran ini dibatalkan, jadi hasilnya tidak dapat diterbitkan.",
  result_competition_cancelled:
    "Kompetisi ini dibatalkan, jadi hasilnya tidak dapat disimpan atau diterbitkan.",
  result_already_published: "Hasil sudah diterbitkan. Batalkan publikasi sebelum mengubahnya.",
  result_label_required: "Simpan label hasil sebagai draf sebelum menerbitkan.",
  result_own_place: OWN_RESULT_MESSAGE,
  result_actor_is_entrant: ENTRANT_RESULT_MESSAGE,
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
};

async function readResultErrorMessage(res: Response, fallback: string): Promise<string> {
  const body: { error?: { code?: ResultErrorCode } } | null = await res.json().catch(() => null);
  const code = body?.error?.code;
  if (!code) return fallback;
  return RESULT_ERROR_MESSAGES[code] ?? fallback;
}

type Props = {
  apiBasePath: string;
  initialStatus: CompetitionResultStatus;
  initialLabel: string | null;
  initialNotes: string | null;
  initialIsWinner: boolean;
  registrationType: "individual" | "team";
  teamName: string | null;
  activeMemberCount: number | null;
};

// Institution admin tooling acting on another user's registration — uses plain fetch.
// Per CLAUDE.md Rule #16 the cross-session session-match guard does NOT apply here.
export function ResultForm({
  apiBasePath,
  initialStatus,
  initialLabel,
  initialNotes,
  initialIsWinner,
  registrationType,
  teamName,
  activeMemberCount,
}: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const winnerHelpId = useId();
  const headingId = useId();
  const [label, setLabel] = useState<string>(initialLabel ?? "");
  const [notes, setNotes] = useState<string>(initialNotes ?? "");
  const [isWinner, setIsWinner] = useState<boolean>(initialIsWinner);
  const [status, setStatus] = useState<CompetitionResultStatus>(initialStatus);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const res = await fetch(apiBasePath, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resultLabel: label.trim() || null,
          resultNotes: notes.trim() || null,
          isWinner,
        }),
      });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, "Gagal menyimpan. Coba lagi."),
        });
        return;
      }
      addToast({ type: "success", message: "Tersimpan sebagai draf." });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal menyimpan: kesalahan jaringan" });
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    setPublishing(true);
    try {
      const res = await fetch(`${apiBasePath}/publish`, { method: "POST" });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, "Gagal mempublikasikan. Coba lagi."),
        });
        return;
      }
      setStatus("published");
      addToast({ type: "success", message: "Hasil dipublikasikan." });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal mempublikasikan: kesalahan jaringan" });
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    setUnpublishing(true);
    try {
      const res = await fetch(`${apiBasePath}/unpublish`, { method: "POST" });
      if (!res.ok) {
        addToast({
          type: "error",
          message: await readResultErrorMessage(res, "Gagal membatalkan publikasi. Coba lagi."),
        });
        return;
      }
      setStatus("draft");
      addToast({ type: "success", message: "Publikasi dibatalkan. Hasil kembali ke draf." });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal membatalkan publikasi: kesalahan jaringan" });
    } finally {
      setUnpublishing(false);
    }
  };

  const teamContext =
    registrationType === "team" && teamName ? (
      <p className="participant-team-context">
        Tim: <span className="team-name">{teamName}</span>
        {activeMemberCount !== null && (
          <span className="record-meta">({activeMemberCount} anggota)</span>
        )}
        <span className="record-meta">Menerbitkan akan memperbarui semua anggota tim.</span>
      </p>
    ) : null;

  if (status === "published") {
    return (
      <section className="brand-band palm-block result-block" aria-labelledby={headingId}>
        <div className="result-block-head">
          <h2 id={headingId}>Hasil kompetisi</h2>
          <span className="result-block-status">
            <Icon name="check" size="sm" aria-hidden="true" />
            Dipublikasikan
          </span>
        </div>
        {teamContext}
        <div className="result-block-row">
          <dl className="result-block-values">
            <div>
              <dt>Label hasil</dt>
              <dd className="result-block-label">{label}</dd>
            </div>
            <div>
              <dt>Catatan hasil</dt>
              {/* One line: a long note is cut with an ellipsis and read in full on hover. */}
              <dd className="result-block-note" title={notes || undefined}>
                {notes || "—"}
              </dd>
            </div>
          </dl>
          <Button variant="outline" type="button" onClick={handleUnpublish} loading={unpublishing}>
            Batalkan
          </Button>
        </div>
        {isWinner ? (
          <p className="result-block-footnote">Tampil sebagai pemenang di halaman publik.</p>
        ) : null}
      </section>
    );
  }

  return (
    <section className="page-card participant-result-card" aria-labelledby={headingId}>
      <div className="page-card-head">
        <h2 id={headingId}>Hasil kompetisi</h2>
        <span className="page-card-head-action">
          <span className="status-badge" data-status="awaiting">
            Draf
          </span>
        </span>
      </div>

      {teamContext}

      <label className="form-field">
        <FormLabelText required>Label hasil</FormLabelText>
        <FormInput
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="cth. Juara 1, Finalis, Winner"
        />
        <span className="form-help">Wajib diisi sebelum publikasi.</span>
      </label>

      <label className="form-field">
        <FormLabelText optional>Catatan hasil</FormLabelText>
        <FormTextarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} />
      </label>

      <div className="form-field">
        <CheckboxField
          checked={isWinner}
          onChange={(e) => setIsWinner(e.target.checked)}
          aria-describedby={winnerHelpId}
        >
          Tampilkan sebagai pemenang di halaman publik
        </CheckboxField>
        <span className="form-help" id={winnerHelpId}>
          Label hasil dan nama pemenang akan tampil untuk umum.
        </span>
      </div>

      <div className="card-actions">
        <Button variant="outline" type="button" onClick={handleSaveDraft} loading={saving}>
          Simpan draf
        </Button>
        <Button type="button" onClick={handlePublish} loading={publishing} disabled={!label.trim()}>
          Terbitkan
        </Button>
      </div>
    </section>
  );
}
