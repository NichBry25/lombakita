"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Feedback, FormInputWithUnit, FormLabel, InfoHint, Skeleton } from "@/components/ui";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor, PAYMENT_INSTRUCTIONS_MISSING_TEXT } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import {
  COMPETITION_CHANGED_DURING_EDIT_REASON,
  DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  PUBLISH_LOCK_REASONS,
} from "@/lib/competitions/publish-locks";

type FeeState = { pricing: { paymentWindowDays: number } };

type LoadFailure = { code: string | null };

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  competition_not_found: "Kompetisi tidak ditemukan.",
  forbidden: "Anda tidak punya akses untuk mengatur biaya pendaftaran.",
  competition_invalid_value: "Periksa biaya, mata uang, dan batas waktu pembayaran lalu coba lagi.",
  competition_fee_locked_after_publish: PUBLISH_LOCK_REASONS.feeAmount,
  competition_fee_blocked_active_registrations: DRAFT_PRICE_HELD_BY_REGISTRATIONS_REASON,
  competition_changed_during_edit: COMPETITION_CHANGED_DURING_EDIT_REASON,
  competition_institution_not_verified:
    "Institusi harus terverifikasi sebelum dapat memungut biaya pendaftaran. Kompetisi gratis tetap dapat dipublikasikan.",
  payment_instructions_missing: PAYMENT_INSTRUCTIONS_MISSING_TEXT,
  fee_rule_not_in_force:
    "Tarif layanan Lombakita belum dikonfigurasi, sehingga pendaftaran berbayar belum dapat diaktifkan. Hubungi tim Lombakita.",
  competition_fee_disclosure_required:
    "Setujui rincian biaya layanan Lombakita sebelum mengaktifkan pendaftaran berbayar.",
  competition_fee_not_enabled: "Biaya pendaftaran belum aktif.",
};

const SAVE_FALLBACK = "Biaya pendaftaran gagal disimpan. Coba lagi.";

const SEVERAL_CABANG_PAYMENT_WINDOW_NOTE =
  "Harga diatur per gelombang di setiap cabang. Di sini Anda mengatur batas waktu pembayaran.";

const ONLY_CABANG_PAYMENT_WINDOW_NOTE =
  "Harga diatur per gelombang di bagian Detail dan peserta. Di sini Anda mengatur batas waktu pembayaran.";

const ALL_CABANG_FREE_LINE =
  "Semua cabang gratis. Biaya pendaftaran diatur per cabang di bagian Detail dan peserta.";

const ONLY_CABANG_FREE_LINE =
  "Lomba ini gratis. Biaya pendaftaran diatur di bagian Detail dan peserta.";

const LOAD_FAILURE_MESSAGE = describePartLoadFailure("fee");

const LOAD_ERROR_COPY: Partial<Record<string, string>> = { forbidden: SAVE_ERROR_COPY.forbidden };

// Moves the payment window alone. The fee route's PATCH reads nothing else, so no price travels here.
const sendPaymentWindow = async (
  expectedUserId: string,
  base: string,
  windowDays: string,
): Promise<CompetitionPartSaveResult> => {
  try {
    const response = await sessionFetch(expectedUserId, base, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paymentWindowDays: Number.parseInt(windowDays, 10) }),
    });
    if (!response.ok) {
      const code = await readErrorCode(response);
      return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      errorMessage: "Biaya pendaftaran gagal disimpan karena gangguan koneksi.",
    };
  }
};

const FeeSectionNotice = ({ code }: { code: string | null }) => {
  const tone = code === "forbidden" ? "info" : "error";
  const message = errorMessageFor(code, LOAD_ERROR_COPY, LOAD_FAILURE_MESSAGE);
  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>Biaya pendaftaran</h2>
        </div>
      </div>
      <Feedback tone={tone}>{message}</Feedback>
    </section>
  );
};

function WindowOnlyFeeFields({
  windowDays,
  onWindowDaysChange,
  note,
}: {
  windowDays: string;
  onWindowDaysChange: (value: string) => void;
  note: string;
}) {
  return (
    <section className="content-section" aria-labelledby="fee-heading">
      <div className="section-heading control-heading" data-labelled="true">
        <span className="form-label-row">
          <h2 id="fee-heading" className="section-title">
            Biaya pendaftaran
          </h2>
          <InfoHint text={note} />
        </span>
        <div className="form-field fee-window-field">
          <span className="form-label-row">
            <FormLabel htmlFor="fee-window" required>
              Batas waktu pembayaran
            </FormLabel>
            <InfoHint text="Peserta yang belum membayar setelah batas ini kehilangan pendaftarannya." />
          </span>
          <FormInputWithUnit
            id="fee-window"
            unit="hari"
            inputMode="numeric"
            value={windowDays}
            maxLength={3}
            onChange={(event) => onWindowDaysChange(event.target.value.replace(/[^0-9]/g, ""))}
          />
        </div>
      </div>
    </section>
  );
}

// The free line names the step where each cabang sets its price, as a link when the page gives one.
function FreeFeeLine({ line, cabangStepHref }: { line: string; cabangStepHref?: string }) {
  const place = "Detail dan peserta";
  const [before, after] = line.split(place);
  if (cabangStepHref === undefined || after === undefined) {
    return <p className="muted-copy">{line}</p>;
  }
  return (
    <p className="muted-copy">
      {before}
      <Link href={cabangStepHref}>{place}</Link>
      {after}
    </p>
  );
}

const readFailureOf = async (response: Response): Promise<LoadFailure> => {
  const code = await readErrorCode(response);
  return { code };
};

// The payment window of a hosted competition with a paid cabang. Each cabang prices its own waves.
export function CompetitionFeeSection({
  competitionId,
  expectedUserId,
  cabangStepHref,
}: {
  competitionId: string;
  expectedUserId: string;
  // Where each cabang sets its price, linked from the line of a free competition.
  cabangStepHref?: string;
}) {
  const [state, setState] = useState<FeeState | null>(null);
  const [windowDays, setWindowDays] = useState("");
  const [savedWindowDays, setSavedWindowDays] = useState("");
  const [cabangArePaid, setCabangArePaid] = useState<boolean | null>(null);
  const [cabangCount, setCabangCount] = useState(0);
  // The code is null when a request threw, its body could not be read, or the refusal named no code.
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);

  const base = `/api/v1/competitions/${encodeURIComponent(competitionId)}/fee`;
  const categoriesUrl = `/api/v1/competitions/${encodeURIComponent(competitionId)}/categories`;

  const loadFee = useCallback(async () => {
    let response: Response;
    try {
      response = await fetch(base, { credentials: "include" });
    } catch {
      setLoadFailure({ code: null });
      return;
    }
    if (!response.ok) {
      setLoadFailure(await readFailureOf(response));
      return;
    }

    let data: FeeState;
    try {
      data = (await response.json()) as FeeState;
    } catch {
      setLoadFailure({ code: null });
      return;
    }
    const loadedWindowDays = String(data.pricing.paymentWindowDays);
    setState(data);
    setWindowDays(loadedWindowDays);
    setSavedWindowDays(loadedWindowDays);
  }, [base]);

  const loadCabang = useCallback(async () => {
    let response: Response;
    try {
      response = await fetch(categoriesUrl, { credentials: "include" });
    } catch {
      setLoadFailure({ code: null });
      return;
    }
    if (!response.ok) {
      setLoadFailure(await readFailureOf(response));
      return;
    }

    try {
      const answer = (await response.json()) as { categories: { feeWaves: unknown[] }[] };
      setCabangArePaid(hasPaidCabang(answer.categories));
      setCabangCount(answer.categories.length);
    } catch {
      setLoadFailure({ code: null });
    }
  }, [categoriesUrl]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadFee();
      void loadCabang();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadFee, loadCabang]);

  const isDirty = cabangArePaid === true && windowDays !== savedWindowDays;

  const saveWindow = async (): Promise<CompetitionPartSaveResult> => {
    const result = await sendPaymentWindow(expectedUserId, base, windowDays);
    if (!result.ok) return result;
    setSavedWindowDays(windowDays);
    await loadFee();
    return result;
  };

  useCompetitionEditorPart("fee", isDirty, saveWindow);

  const hasFirstAnswers = state !== null && cabangArePaid !== null;
  const isOnlyCabang = cabangCount === 1;

  // Only a failure before the first answers replaces the section; a failed reload after a save keeps
  // the form that is already on screen.
  if (!hasFirstAnswers && loadFailure !== null) {
    return <FeeSectionNotice code={loadFailure.code} />;
  }

  if (!hasFirstAnswers) {
    return (
      <section className="content-section">
        <div className="stack-md" aria-label="Memuat biaya pendaftaran">
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </div>
      </section>
    );
  }

  if (!cabangArePaid) {
    return (
      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>Biaya pendaftaran</h2>
          </div>
        </div>
        <FreeFeeLine
          line={isOnlyCabang ? ONLY_CABANG_FREE_LINE : ALL_CABANG_FREE_LINE}
          cabangStepHref={cabangStepHref}
        />
      </section>
    );
  }

  return (
    <WindowOnlyFeeFields
      windowDays={windowDays}
      onWindowDaysChange={setWindowDays}
      note={isOnlyCabang ? ONLY_CABANG_PAYMENT_WINDOW_NOTE : SEVERAL_CABANG_PAYMENT_WINDOW_NOTE}
    />
  );
}
