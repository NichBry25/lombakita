import type { WordsByLanguage } from "../words";
import { REPOST_REFUSAL_WORDS } from "./repost-refusal-words";
import { STAFF_INSTITUTION_WORDS } from "./staff-institution-words";

type FeaturedRefusalCode =
  | "invalid_competition_id"
  | "invalid_body"
  | "competition_not_found"
  | "competition_not_published"
  | "operator_actor_not_found"
  | "operator_actor_not_platform_ops"
  | "operator_actor_suspended"
  | "operator_actor_conflicted";

// The staff page that curates the featured competitions, its table and the form of a row.
type FeaturedWords = {
  page: {
    title: string;
    description: string;
    publishedCount: (count: number) => string;
    emptyTitle: string;
    emptyDescription: string;
  };
  table: {
    name: string;
    columns: { title: string; institution: string; order: string; actions: string };
    suggestionKinds: { institution: string; competition: string };
    searchLabel: string;
    searchPlaceholder: string;
    countLine: (keptCount: number, totalCount: number, searchedFor: string) => string;
    showAll: string;
    noMatch: string;
  };
  form: {
    featuredLabel: string;
    orderPlaceholder: string;
    orderName: string;
    saveButton: string;
    orderMustBeWhole: string;
    saved: string;
    networkFailed: string;
    fallback: string;
    refusals: Record<FeaturedRefusalCode, string>;
  };
};

const ORDER_MUST_BE_WHOLE_ID = "Urutan harus berupa bilangan bulat.";
const ORDER_MUST_BE_WHOLE_EN = "The order must be a whole number.";

export const FEATURED_WORDS: WordsByLanguage<FeaturedWords> = {
  id: {
    page: {
      title: "Lomba unggulan",
      description: "Atur lomba yang tampil lebih dulu di halaman lomba.",
      publishedCount: (count) => `${count} terbit`,
      emptyTitle: "Belum ada lomba yang terbit",
      emptyDescription: "Lomba bisa dipilih setelah statusnya Terbit.",
    },
    table: {
      name: "Lomba unggulan",
      columns: { title: "Judul", institution: "Institusi", order: "Urutan", actions: "Tindakan" },
      suggestionKinds: { institution: "Institusi", competition: "Lomba" },
      searchLabel: "Cari lomba atau institusi",
      searchPlaceholder: "Judul lomba, nama institusi, atau keduanya",
      countLine: (keptCount, totalCount, searchedFor) =>
        `${keptCount} dari ${totalCount} lomba untuk “${searchedFor}”`,
      showAll: "Tampilkan semua",
      noMatch: "Tidak ada lomba yang cocok dengan pencarian ini.",
    },
    form: {
      featuredLabel: "Unggulan",
      orderPlaceholder: "Urutan",
      orderName: "Urutan unggulan",
      saveButton: "Simpan",
      orderMustBeWhole: ORDER_MUST_BE_WHOLE_ID,
      saved: "Pengaturan unggulan disimpan.",
      networkFailed: "Terjadi kesalahan jaringan.",
      fallback: "Pengaturan unggulan gagal disimpan. Coba lagi.",
      refusals: {
        invalid_competition_id:
          "Permintaan tidak dapat diproses. Muat ulang halaman lalu coba lagi.",
        invalid_body: ORDER_MUST_BE_WHOLE_ID,
        competition_not_found: "Lomba tidak ditemukan.",
        competition_not_published:
          "Hanya lomba berstatus terbit yang dapat dijadikan unggulan. Muat ulang halaman untuk melihat status terbaru.",
        operator_actor_not_found: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.id.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.id.refusals.operator_actor_suspended,
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.id.list.rename.refusals.operator_actor_conflicted,
      },
    },
  },
  en: {
    page: {
      title: "Featured competitions",
      description: "Choose which competitions appear first on the competitions page.",
      publishedCount: (count) => `${count} published`,
      emptyTitle: "No published competitions yet",
      emptyDescription: "A competition can be chosen after its status is Published.",
    },
    table: {
      name: "Featured competitions",
      columns: { title: "Title", institution: "Institution", order: "Order", actions: "Actions" },
      suggestionKinds: { institution: "Institution", competition: "Competition" },
      searchLabel: "Search competitions or institutions",
      searchPlaceholder: "Competition title, institution name or both",
      countLine: (keptCount, totalCount, searchedFor) =>
        `${keptCount} of ${totalCount} ${totalCount === 1 ? "competition" : "competitions"} for “${searchedFor}”`,
      showAll: "Show all",
      noMatch: "No competition matches this search.",
    },
    form: {
      featuredLabel: "Featured",
      orderPlaceholder: "Order",
      orderName: "Featured order",
      saveButton: "Save",
      orderMustBeWhole: ORDER_MUST_BE_WHOLE_EN,
      saved: "Featured setting saved.",
      networkFailed: "Something went wrong with the network.",
      fallback: "Could not save the featured setting. Try again.",
      refusals: {
        invalid_competition_id: "The request cannot be processed. Reload the page, then try again.",
        invalid_body: ORDER_MUST_BE_WHOLE_EN,
        competition_not_found: "Competition not found.",
        competition_not_published:
          "Only competitions with the status Published can be featured. Reload the page to see the latest status.",
        operator_actor_not_found: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_found,
        operator_actor_not_platform_ops:
          REPOST_REFUSAL_WORDS.en.refusals.operator_actor_not_platform_ops,
        operator_actor_suspended: REPOST_REFUSAL_WORDS.en.refusals.operator_actor_suspended,
        operator_actor_conflicted:
          STAFF_INSTITUTION_WORDS.en.list.rename.refusals.operator_actor_conflicted,
      },
    },
  },
};
