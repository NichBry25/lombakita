import { HOST_CHECK_WITHDRAWN_TOAST_TEXT } from "@/components/institution/competition-publish-messages";
import type { WordsByLanguage } from "../words";
import { COMPETITION_ACTION_WORDS } from "./competition-action-words";
import { COMPETITION_REFUSAL_WORDS } from "./competition-refusal-words";

type HostCheckWords = {
  // The button and the confirming action of its pop-up read the same words.
  withdrawButton: string;
  confirmTitle: string;
  confirmBody: string;
  keepButton: string;
  withdrawn: string;
  refusals: Record<"host_check_not_pending" | "competition_not_found", string>;
  failed: string;
  notSent: string;
};

export const HOST_CHECK_WORDS: WordsByLanguage<HostCheckWords> = {
  id: {
    withdrawButton: "Tarik Permintaan",
    confirmTitle: "Tarik permintaan ini?",
    confirmBody:
      "Staf tidak akan memeriksa draf ini lagi. Setelah ditarik, draf bisa diubah dan dikirim untuk diperiksa lagi.",
    keepButton: "Batal",
    withdrawn: HOST_CHECK_WITHDRAWN_TOAST_TEXT,
    refusals: {
      host_check_not_pending: "Permintaan ini sudah tidak menunggu keputusan. Muat ulang halaman.",
      competition_not_found: COMPETITION_ACTION_WORDS.id.save.competitionNotFound,
    },
    failed: "Permintaan gagal ditarik. Coba lagi.",
    notSent: COMPETITION_REFUSAL_WORDS.id.requestNotSent,
  },
  en: {
    withdrawButton: "Withdraw request",
    confirmTitle: "Withdraw this request?",
    confirmBody:
      "Staff will not check this draft anymore. After you withdraw the request, you can change the draft and send it to be checked again.",
    keepButton: "Go back",
    withdrawn: "Request withdrawn. You can change the draft again.",
    refusals: {
      host_check_not_pending: "This request is no longer waiting for a decision. Reload the page.",
      competition_not_found: COMPETITION_ACTION_WORDS.en.save.competitionNotFound,
    },
    failed: "Could not withdraw the request. Try again.",
    notSent: COMPETITION_REFUSAL_WORDS.en.requestNotSent,
  },
};
