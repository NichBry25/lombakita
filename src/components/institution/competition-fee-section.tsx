"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { Feedback, FormInputWithUnit, FormLabel, InfoHint, Skeleton } from "@/components/ui";
import {
  ClosableFields,
  describePartLoadFailure,
  useColleagueRefusal,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { readColleagueChange } from "@/components/institution/competition-colleague-change";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { hasPaidCabang } from "@/lib/competitions/paid-competition";
import { wordsIn } from "@/lib/language/words";
import { BRANCH_EDITOR_WORDS } from "@/lib/language/words/branch-editor-words";
import { COMPETITION_SECTION_WORDS } from "@/lib/language/words/competition-section-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

type FeeState = { editedAt: string | null; pricing: { paymentWindowDays: number } };

type LoadFailure = { code: string | null };

const FeeSectionNotice = ({ code }: { code: string | null }) => {
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const tone = code === "forbidden" ? "info" : "error";
  const loadErrorCopy = { forbidden: words.feeSaveRefusals.forbidden };
  const loadFailureMessage = describePartLoadFailure("fee", language);
  const message = errorMessageFor(code, loadErrorCopy, loadFailureMessage, language);
  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>{words.feeHeading}</h2>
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
  const words = useWords(BRANCH_EDITOR_WORDS);
  return (
    <section className="content-section" aria-labelledby="fee-heading">
      <div className="section-heading control-heading" data-labelled="true">
        <span className="form-label-row">
          <h2 id="fee-heading" className="section-title">
            {words.feeHeading}
          </h2>
          <InfoHint text={note} />
        </span>
        <div className="form-field fee-window-field">
          <span className="form-label-row">
            <FormLabel htmlFor="fee-window" required>
              {words.paymentWindowLabel}
            </FormLabel>
            <InfoHint text={words.paymentWindowHint} />
          </span>
          <FormInputWithUnit
            id="fee-window"
            unit={words.paymentWindowUnit(windowDays)}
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
  const place = useWords(BRANCH_EDITOR_WORDS).priceStepName;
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
  const language = useLanguage();
  const words = useWords(BRANCH_EDITOR_WORDS);
  const [state, setState] = useState<FeeState | null>(null);
  const [windowDays, setWindowDays] = useState("");
  const [savedWindowDays, setSavedWindowDays] = useState("");
  const [cabangArePaid, setCabangArePaid] = useState<boolean | null>(null);
  const [cabangCount, setCabangCount] = useState(0);
  // The code is null when a request threw, its body could not be read, or the refusal named no code.
  const [loadFailure, setLoadFailure] = useState<LoadFailure | null>(null);

  const base = `/api/v1/competitions/${encodeURIComponent(competitionId)}/fee`;
  const categoriesUrl = `/api/v1/competitions/${encodeURIComponent(competitionId)}/categories`;

  // When the stored window was last edited, as of the read that filled the field.
  const [editedAt, setEditedAt] = useState<string | null>(null);

  const loadFee = useCallback(async (): Promise<boolean> => {
    let response: Response;
    try {
      response = await fetch(base, { credentials: "include" });
    } catch {
      setLoadFailure({ code: null });
      return false;
    }
    if (!response.ok) {
      setLoadFailure(await readFailureOf(response));
      return false;
    }

    let data: FeeState;
    try {
      data = (await response.json()) as FeeState;
    } catch {
      setLoadFailure({ code: null });
      return false;
    }
    const loadedWindowDays = String(data.pricing.paymentWindowDays);
    setState(data);
    setWindowDays(loadedWindowDays);
    setSavedWindowDays(loadedWindowDays);
    setEditedAt(data.editedAt);
    return true;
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

  const { isReadingLatest, latestReadFailed, refusedForColleague } = useColleagueRefusal(
    loadFee,
    setEditedAt,
  );

  // Moves the payment window alone. The fee route's PATCH reads nothing else, so no price travels
  // here.
  const sendWindow = async (
    sentDays: string,
    seenEditedAt: string | null,
  ): Promise<CompetitionPartSaveResult> => {
    try {
      const response = await sessionFetch(expectedUserId, base, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          paymentWindowDays: Number.parseInt(sentDays, 10),
          seenEditedAt,
        }),
      });
      if (!response.ok) {
        const colleagueChange = await readColleagueChange(response);
        if (colleagueChange !== null) {
          return refusedForColleague(words.feeSaveFallback, colleagueChange, (refusedEditedAt) =>
            sendWindow(sentDays, refusedEditedAt),
          );
        }
        const code = await readErrorCode(response);
        return {
          ok: false,
          errorMessage: errorMessageFor(
            code,
            words.feeSaveRefusals,
            words.feeSaveFallback,
            language,
          ),
        };
      }
      // The answer holds no value, so the sent one is the saved one and the field is left as typed.
      setSavedWindowDays(sentDays);
      return { ok: true };
    } catch {
      return { ok: false, errorMessage: words.feeNetworkFailed };
    }
  };

  const saveWindow = () => sendWindow(windowDays, editedAt);

  useCompetitionEditorPart("fee", isDirty, saveWindow);

  const hasFirstAnswers = state !== null && cabangArePaid !== null;
  const isOnlyCabang = cabangCount === 1;

  // Only a failure before the first answers replaces the section.
  if (!hasFirstAnswers && loadFailure !== null) {
    return <FeeSectionNotice code={loadFailure.code} />;
  }

  if (!hasFirstAnswers) {
    return (
      <section className="content-section">
        <div className="stack-md" aria-label={words.loadingFeeName}>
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
            <h2>{words.feeHeading}</h2>
          </div>
        </div>
        <FreeFeeLine
          line={isOnlyCabang ? words.onlyBranchFreeLine : words.allBranchesFreeLine}
          cabangStepHref={cabangStepHref}
        />
      </section>
    );
  }

  return (
    <>
      {isReadingLatest ? (
        <p className="muted-copy" role="status">
          {wordsIn(COMPETITION_SECTION_WORDS, language).loading}
        </p>
      ) : null}
      {latestReadFailed ? (
        <Feedback tone="error">{describePartLoadFailure("fee", language)}</Feedback>
      ) : null}
      <ClosableFields isClosed={isReadingLatest}>
        <WindowOnlyFeeFields
          windowDays={windowDays}
          onWindowDaysChange={setWindowDays}
          note={isOnlyCabang ? words.paymentWindowNoteOfOnly : words.paymentWindowNoteOfSeveral}
        />
      </ClosableFields>
    </>
  );
}
