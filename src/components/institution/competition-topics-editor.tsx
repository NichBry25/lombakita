"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Feedback, TagChoiceChip } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import {
  describePartLoadFailure,
  useCompetitionEditorPart,
  type CompetitionPartSaveResult,
} from "@/components/institution/competition-editor-parts";
import { PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON } from "@/lib/competitions/publish-locks";
import { COMPETITION_TOPIC_OPTIONS, MAX_COMPETITION_TOPICS } from "@/lib/competitions/topics";
import { CONTACT_REQUIRED_TO_SAVE_MESSAGE } from "@/lib/competitions/competition-contacts";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { ORGANIZER_COMPETITION_FROZEN_MESSAGE } from "@/lib/competitions/competition-freeze-copy";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";

const SAVE_ERROR_COPY: Partial<Record<string, string>> = {
  competition_frozen: ORGANIZER_COMPETITION_FROZEN_MESSAGE,
  competition_organizer_contact_missing: CONTACT_REQUIRED_TO_SAVE_MESSAGE,
  forbidden: "Anda tidak memiliki akses ke kompetisi institusi ini.",
  competition_topics_invalid: "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
  competition_topics_invalid_value: "Pilih topik dari daftar yang tersedia.",
  competition_topics_duplicate: "Satu topik hanya dapat dipilih sekali.",
  competition_topics_too_many: "Maksimal 5 topik.",
  competition_public_edit_blocked_trust_removed: PUBLIC_EDIT_HELD_AFTER_TRUST_REMOVAL_REASON,
};

const SAVE_FALLBACK = "Gagal menyimpan topik. Coba lagi.";

/** Replaces the competition's topics. A refusal or a failed request comes back as the error text. */
export const saveCompetitionTopics = async (
  expectedUserId: string,
  competitionId: string,
  topics: string[],
): Promise<CompetitionPartSaveResult> => {
  try {
    const response = await sessionFetch(
      expectedUserId,
      `/api/v1/competitions/${competitionId}/topics`,
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ topics }),
      },
    );
    if (!response.ok) {
      const code = await readErrorCode(response);
      return { ok: false, errorMessage: errorMessageFor(code, SAVE_ERROR_COPY, SAVE_FALLBACK) };
    }
    return { ok: true };
  } catch {
    return { ok: false, errorMessage: "Gagal menyimpan topik karena gangguan koneksi." };
  }
};

const TopicsSection = ({ children }: { children: ReactNode }) => (
  <section className="content-section tag-section stack-md">
    <div className="stack-xs">
      <h2 className="section-title">Topik</h2>
      <p className="form-help">Pilih 1 sampai 5 topik. Topik pertama tampil sebagai label utama.</p>
    </div>
    {children}
  </section>
);

export const TopicCheckboxes = ({
  picked,
  onToggle,
}: {
  picked: readonly string[];
  onToggle: (topic: string) => void;
}) => {
  const isAtLimit = picked.length >= MAX_COMPETITION_TOPICS;
  return (
    <div className="stack-sm">
      <div className="tag-choice-list">
        {COMPETITION_TOPIC_OPTIONS.map((option) => {
          const pickIndex = picked.indexOf(option.value);
          const isPicked = pickIndex !== -1;
          return (
            <TagChoiceChip
              key={option.value}
              checked={isPicked}
              disabled={isAtLimit && !isPicked}
              onChange={() => onToggle(option.value)}
            >
              {isPicked ? (
                <span className="tag-choice-chip-order" aria-hidden="true">
                  {pickIndex + 1}
                </span>
              ) : null}
              {option.label}
              {isPicked ? <span className="sr-only">(topik ke-{pickIndex + 1})</span> : null}
            </TagChoiceChip>
          );
        })}
      </div>
      {isAtLimit ? (
        <p className="form-help" role="status">
          Maksimal {MAX_COMPETITION_TOPICS} topik.
        </p>
      ) : null}
    </div>
  );
};

export const togglePicked = (picked: readonly string[], topic: string): string[] => {
  if (picked.includes(topic)) return picked.filter((item) => item !== topic);
  if (picked.length >= MAX_COMPETITION_TOPICS) return [...picked];
  return [...picked, topic];
};

type StoredTopicsProps = { competitionId: string; expectedUserId: string };

// A competition that does not exist yet has nothing to load or save, so its creator holds the topics.
type ControlledTopicsProps = {
  competitionId?: undefined;
  value: string[];
  onChange: (topics: string[]) => void;
};

export const CompetitionTopicsEditor = (props: StoredTopicsProps | ControlledTopicsProps) => {
  if (props.competitionId === undefined) {
    return <ControlledTopicsEditor value={props.value} onChange={props.onChange} />;
  }
  return (
    <StoredTopicsEditor competitionId={props.competitionId} expectedUserId={props.expectedUserId} />
  );
};

const ControlledTopicsEditor = ({
  value,
  onChange,
}: Omit<ControlledTopicsProps, "competitionId">) => (
  <TopicsSection>
    <TopicCheckboxes picked={value} onToggle={(topic) => onChange(togglePicked(value, topic))} />
  </TopicsSection>
);

const sameTopicsInOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((topic, index) => topic === b[index]);

const StoredTopicsEditor = ({ competitionId, expectedUserId }: StoredTopicsProps) => {
  const { addToast } = useToast();
  const [picked, setPicked] = useState<string[]>([]);
  const [savedTopics, setSavedTopics] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);

  const loadTopics = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch(`/api/v1/competitions/${competitionId}/topics`, {
        cache: "no-store",
        credentials: "include",
      });
      if (!response.ok) {
        addToast({ type: "error", message: "Gagal memuat topik." });
        return;
      }
      const { topics } = (await response.json()) as { topics: string[] };
      setPicked(topics);
      setSavedTopics(topics);
      setHasLoaded(true);
    } catch {
      addToast({ type: "error", message: "Gagal memuat topik." });
    } finally {
      setIsLoading(false);
    }
  }, [competitionId, addToast]);

  useEffect(() => {
    void loadTopics();
  }, [loadTopics]);

  const isDirty = !sameTopicsInOrder(picked, savedTopics);

  const saveTopics = async (): Promise<CompetitionPartSaveResult> => {
    const sentTopics = [...picked];
    const result = await saveCompetitionTopics(expectedUserId, competitionId, sentTopics);
    if (result.ok) setSavedTopics(sentTopics);
    return result;
  };

  useCompetitionEditorPart("topics", isDirty, saveTopics);

  return (
    <TopicsSection>
      {isLoading ? (
        <p className="muted-copy">Memuat topik…</p>
      ) : !hasLoaded ? (
        <Feedback tone="error">{describePartLoadFailure("topics")}</Feedback>
      ) : (
        <div className="stack-md">
          <TopicCheckboxes
            picked={picked}
            onToggle={(topic) => setPicked(togglePicked(picked, topic))}
          />
        </div>
      )}
    </TopicsSection>
  );
};
