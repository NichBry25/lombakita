import type { WordsByLanguage } from "../words";

type DeletedAccountWords = {
  name: string;
  institutionName: string;
  text: string;
  suspensionReason: string;
  institutionSuspensionReason: string;
};

// What a deletion leaves on the records that stay. The server stores the Indonesian side.
export const DELETED_ACCOUNT_WORDS: WordsByLanguage<DeletedAccountWords> = {
  id: {
    name: "Akun dihapus",
    institutionName: "Institusi dihapus",
    text: "[dihapus]",
    suspensionReason: "Akun dihapus atas permintaan pemilik",
    institutionSuspensionReason: "Pemilik akun meminta penghapusan data",
  },
  en: {
    name: "Deleted account",
    institutionName: "Deleted institution",
    text: "[deleted]",
    suspensionReason: "Account deleted at the request of its owner",
    institutionSuspensionReason: "The account owner asked for the data to be deleted",
  },
};
