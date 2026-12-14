"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, FormLabel, FormLabelText, FormTextarea, StarRatingInput } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { sessionFetch } from "@/lib/session/session-fetch";

// A key "<code>.<field>" holds the sentence for a refusal about one field.
const REVIEW_ERROR_COPY: Partial<Record<string, string>> = {
  forbidden: "Akun Anda bukan akun kandidat. Masuk dengan akun kandidat untuk melanjutkan.",
  "review_invalid_value.stars": "Pilih penilaian 0,5 sampai 5 bintang.",
  "review_invalid_value.body": "Ulasan maksimal 2000 karakter.",
  review_invalid_value: "Periksa penilaian dan ulasan Anda lalu coba lagi.",
  review_not_eligible: "Hanya peserta dengan pendaftaran terkonfirmasi yang dapat memberi ulasan.",
  review_not_open: "Ulasan dibuka setelah hasil diumumkan.",
  review_competition_cancelled: "Kompetisi ini dibatalkan, jadi tidak menerima ulasan.",
};

const REVIEW_SAVE_FALLBACK = "Gagal menyimpan ulasan. Coba lagi.";

const refusalCopyKey = (
  code: string | undefined,
  field: string | undefined,
): string | undefined => {
  const fieldKey = `${code}.${field}`;
  return field && REVIEW_ERROR_COPY[fieldKey] ? fieldKey : code;
};

type Props = {
  competitionId: string;
  expectedUserId: string;
  initialReview: { stars: number; body: string | null } | null;
};

export function CompetitionReviewForm({ competitionId, expectedUserId, initialReview }: Props) {
  const router = useRouter();
  const { addToast } = useToast();
  const [stars, setStars] = useState(initialReview?.stars ?? 5);
  const [body, setBody] = useState(initialReview?.body ?? "");
  const [isSaving, setIsSaving] = useState(false);

  const onSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaving) return;
    setIsSaving(true);
    try {
      const response = await sessionFetch(
        expectedUserId,
        `/api/v1/competitions/${competitionId}/reviews/me`,
        {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ stars, body }),
        },
      );
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string; details?: { fields?: string[] } };
        } | null;
        const copyKey = refusalCopyKey(payload?.error?.code, payload?.error?.details?.fields?.[0]);
        addToast({
          type: "error",
          message: errorMessageFor(copyKey, REVIEW_ERROR_COPY, REVIEW_SAVE_FALLBACK),
        });
        return;
      }
      addToast({
        type: "success",
        message: initialReview ? "Ulasan diperbarui." : "Ulasan terkirim. Terima kasih!",
      });
      router.refresh();
    } catch {
      addToast({ type: "error", message: "Gagal menyimpan ulasan karena gangguan koneksi." });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form className="stack-sm" onSubmit={onSubmit}>
      <div className="form-field">
        <FormLabelText id="review-rating-label" required>
          Penilaian
        </FormLabelText>
        <StarRatingInput
          id="review-rating"
          labelledBy="review-rating-label"
          value={stars}
          onChange={setStars}
        />
      </div>
      <div className="form-field">
        <FormLabel htmlFor="review-body" optional>
          Ulasan
        </FormLabel>
        <FormTextarea
          id="review-body"
          rows={3}
          value={body}
          maxLength={2000}
          onChange={(event) => setBody(event.target.value)}
        />
      </div>
      <Button type="submit" loading={isSaving}>
        {initialReview ? "Simpan" : "Kirim ulasan"}
      </Button>
    </form>
  );
}
