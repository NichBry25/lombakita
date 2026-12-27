// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "@/components/language/language-context";
import { UIPrimitivesProvider } from "@/components/ui/primitives";
import type { AppLanguage } from "@/lib/language/app-languages";
import { answerStorageUploadsWithFetch } from "@/test/fake-storage-upload";
import { CandidatePaymentPanel, type CandidatePaymentPanelProps } from "./candidate-payment-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const PUT_URL = "https://storage.example.test/put";

const PAYMENT: CandidatePaymentPanelProps["payment"] = {
  currency: "IDR",
  owedAmount: 150_000,
  priceNow: null,
  dueAt: null,
  deadlineSuspended: false,
  competitionUnderReview: false,
  status: "pending",
  registrationStatus: "confirmed",
  registrationCancellationReason: null,
  instructions: null,
  instructionsHiddenFromViewer: false,
  proof: null,
  proofSender: null,
  isTeamPayment: true,
  isPayer: false,
  canSubmitProof: true,
  canResubmitProof: false,
};

const SEND_NAMES: Record<AppLanguage, string> = {
  id: "Kirim bukti transfer",
  en: "Send proof of transfer",
};

type RequestName = "upload address" | "record";

const SERVER_SENTENCE =
  "Bukti transfer tim ini sudah dikirim oleh Budi Santoso. Jika Anda juga sudah mentransfer, hubungi penyelenggara.";

// The upload address and the storage succeed unless the refused request comes before them.
const refuseRequest = (request: RequestName, details: { senderName: string } | undefined) => {
  const error = { code: "team_payment_proof_already_sent", message: SERVER_SENTENCE, details };
  const refusal = () => new Response(JSON.stringify({ error }), { status: 409 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/upload-url")) {
        if (request === "upload address") return refusal();
        return new Response(JSON.stringify({ uploadUrl: PUT_URL, r2Key: "proof-key-1" }));
      }
      if (url === PUT_URL) return new Response(null, { status: 200 });
      return refusal();
    }),
  );
  answerStorageUploadsWithFetch();
};

const sendReceipt = (language: AppLanguage) => {
  render(
    <LanguageProvider language={language}>
      <UIPrimitivesProvider>
        <CandidatePaymentPanel
          step={1}
          expectedUserId="user-1"
          competitionId="comp-1"
          registrationId="reg-1"
          payment={PAYMENT}
        />
      </UIPrimitivesProvider>
    </LanguageProvider>,
  );
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(["0123456789"], "bukti.jpg", { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: SEND_NAMES[language] }));
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the proof of a teammate, in both languages", () => {
  const NAMED = { senderName: "Budi Santoso" };
  const ENGLISH_NAMED =
    "Budi Santoso has already sent the proof of transfer for your team. If you have also made a transfer, contact the organizer.";
  const ENGLISH_UNNAMED =
    "Another member of your team has already sent the proof of transfer. If you have also made a transfer, contact the organizer.";

  const CASES = (["upload address", "record"] as const).flatMap((request) => [
    ["id", request, "with the sender's name", NAMED, SERVER_SENTENCE] as const,
    ["en", request, "with the sender's name", NAMED, ENGLISH_NAMED] as const,
    ["id", request, "without the sender's name", undefined, SERVER_SENTENCE] as const,
    ["en", request, "without the sender's name", undefined, ENGLISH_UNNAMED] as const,
  ]);

  it.each(CASES)(
    "says in %s what the %s refused %s",
    async (language, request, _answer, details, sentence) => {
      refuseRequest(request, details);

      sendReceipt(language);

      expect(await screen.findByText(sentence)).toBeTruthy();
    },
  );
});
