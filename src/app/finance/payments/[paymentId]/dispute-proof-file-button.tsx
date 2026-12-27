"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Button, Icon } from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { useLanguage } from "@/components/language/language-context";
import { wordsIn } from "@/lib/language/words";
import { PAYMENT_DISPUTE_WORDS } from "@/lib/language/words/payment-dispute-words";

/**
 * Opens the receipt itself, through a short-lived signed link.
 *
 * THE ONLY CONTROL ON THIS SURFACE, and it reads rather than decides (DEC-0162). It is a button
 * rather than a link because the URL does not exist until it is asked for: the server mints a
 * presigned link with a two-minute life and writes the audit row naming the payer before returning
 * it, so a href rendered into the page would be a standing key to somebody's bank details.
 */
export function DisputeProofFileButton({ proofId }: { proofId: string }) {
  const { addToast } = useToast();
  const [isOpening, setIsOpening] = useState(false);
  const language = useLanguage();
  // A failure is worded in the language the page has when the answer arrives.
  const languageRef = useRef(language);
  useLayoutEffect(() => {
    languageRef.current = language;
  });
  const words = wordsIn(PAYMENT_DISPUTE_WORDS, language).proofFile;

  const open = async () => {
    setIsOpening(true);
    try {
      const response = await fetch(`/api/finance-ops/payment-proofs/${proofId}/view`, {
        method: "POST",
      });

      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as {
          error?: { code?: string };
        } | null;
        const failureWords = wordsIn(PAYMENT_DISPUTE_WORDS, languageRef.current).proofFile;
        addToast({
          type: "error",
          message: errorMessageFor(
            payload?.error?.code,
            failureWords.refusals,
            failureWords.fallback,
            languageRef.current,
          ),
        });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      const failureWords = wordsIn(PAYMENT_DISPUTE_WORDS, languageRef.current).proofFile;
      addToast({ type: "error", message: failureWords.connectionFailed });
    } finally {
      setIsOpening(false);
    }
  };

  return (
    <Button
      type="button"
      variant="link"
      loading={isOpening}
      leadingIcon={<Icon name="eye" size="sm" />}
      onClick={() => void open()}
    >
      {words.viewButton}
    </Button>
  );
}
