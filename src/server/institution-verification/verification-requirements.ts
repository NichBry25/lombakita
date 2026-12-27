import type { InstitutionType } from "@/server/db/schema";

// Exhaustive mapping of institution type to the document types required for verification.
// document_type values are the canonical string keys stored on institution_verification_documents.
// Labels are Indonesian, shown in forms and ops review surfaces.

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  ktp: "KTP (Kartu Tanda Penduduk)",
  npwp: "NPWP (Nomor Pokok Wajib Pajak)",
  nib: "NIB (Nomor Induk Berusaha)",
  akta_pendirian: "Akta pendirian",
  sk_kemenkumham: "SK Kemenkumham",
  sk_pendirian: "SK pendirian",
  surat_keterangan_organisasi: "Surat keterangan organisasi",
  ktm: "KTM (Kartu Tanda Mahasiswa)",
};

// The notes the server writes on a request it closes. The verification page finds a stored note by
// its text, so they live in a module the browser can load.
export const TICK_TAKEN_CLOSED_REQUEST_NOTE =
  "Ditutup karena centang institusi dicabut atau ditolak staf. Centang hanya dapat didapat lagi lewat dokumen.";
export const PATH_A_CLOSED_REQUEST_NOTE =
  "Ditutup karena centang sudah didapat lewat email organisasi.";
export const PROOF_REQUESTED_CLOSES_PATH_B_NOTE =
  "Ditutup karena staf meminta bukti nama. Bukti nama hanya dapat dikirim lewat dokumen.";
export const REMOVAL_CLOSES_PATH_B_NOTE =
  "Ditutup karena centang institusi dicabut otomatis. Centang hanya dapat didapat lagi lewat dokumen.";

// `personal` carries no documents: a personal institution is its owner, and the owner is vetted by
// host trust. createVerificationSubmission refuses a personal
// institution outright, so this entry exists only to keep the map exhaustive over InstitutionType.
export const REQUIRED_DOCUMENTS_BY_TYPE: Record<InstitutionType, readonly string[]> = {
  personal: [],
  company: ["npwp", "nib"],
  foundation: ["npwp", "akta_pendirian", "sk_kemenkumham"],
  university: ["sk_pendirian"],
  campus_organization: ["surat_keterangan_organisasi", "ktm"],
};

export const getRequiredDocumentsForType = (type: InstitutionType): readonly string[] =>
  REQUIRED_DOCUMENTS_BY_TYPE[type];

const CONTENT_TYPE_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ["pdf", "application/pdf"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["webp", "image/webp"],
]);

const ALLOWED_VERIFICATION_CONTENT_TYPES: ReadonlySet<string> = new Set(
  CONTENT_TYPE_BY_EXTENSION.values(),
);

export const VERIFICATION_FILE_ACCEPT_ATTRIBUTE = Array.from(CONTENT_TYPE_BY_EXTENSION.keys())
  .map((extension) => `.${extension}`)
  .join(",");

export const VERIFICATION_FILE_MAX_BYTES = 50 * 1024 * 1024;

export const isAllowedVerificationContentType = (contentType: string): boolean =>
  ALLOWED_VERIFICATION_CONTENT_TYPES.has(contentType);

// A browser or a file provider can report no type, or a generic one, for a file that is allowed, so
// the name answers for every type that is not.
export const verificationContentTypeOf = (file: { name: string; type: string }): string => {
  if (isAllowedVerificationContentType(file.type)) return file.type;
  const dot = file.name.lastIndexOf(".");
  const extension = dot < 0 ? "" : file.name.slice(dot + 1).toLowerCase();
  return CONTENT_TYPE_BY_EXTENSION.get(extension) ?? file.type;
};

// Returns the set of document types missing from the submitted list.
// An empty set means all required documents are present.
export const getMissingDocuments = (
  targetType: InstitutionType,
  submittedDocumentTypes: string[],
): string[] => {
  const required = getRequiredDocumentsForType(targetType);
  const submitted = new Set(submittedDocumentTypes);
  return required.filter((d) => !submitted.has(d));
};

// Returns true when all required documents for the target type are present.
export const validateSubmissionDocuments = (
  targetType: InstitutionType,
  submittedDocumentTypes: string[],
): boolean => getMissingDocuments(targetType, submittedDocumentTypes).length === 0;

// Known personal-provider email domains. Used to derive the email_domain_flag for university
// and campus_organization submissions: true = institutional domain, false = personal provider.
// Read through isPersonalEmailDomain, which also covers the country variants of the big brands.
export const PERSONAL_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.id",
  "yahoo.co.uk",
  "yahoo.co.jp",
  "ymail.com",
  "rocketmail.com",
  "outlook.com",
  "outlook.co.id",
  "hotmail.com",
  "hotmail.co.id",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "protonmail.com",
  "protonmail.ch",
  "proton.me",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "gmx.de",
  "web.de",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "tutanota.com",
  "tutanota.de",
  "tuta.io",
  "mail.ru",
  "qq.com",
  "163.com",
  "126.com",
  "fastmail.com",
  "hey.com",
  "naver.com",
  "rediffmail.com",
  "gmx.at",
  "gmx.ch",
  "gmx.fr",
  "gmx.us",
  "gmx.co.uk",
  "yahoo.ne.jp",
  "zoho.eu",
  "zohomail.com",
  "yandex.kz",
  "yandex.by",
  "inbox.ru",
  "bk.ru",
  "list.ru",
  "foxmail.com",
  "yeah.net",
  "fastmail.fm",
  "tuta.com",
  "email.com",
  "windowslive.com",
  "telkom.net",
  "zohomail.eu",
  "zohomail.in",
  "zoho.in",
  "ya.ru",
  "yandex.ua",
  "yandex.com.tr",
  "internet.ru",
  "tutamail.com",
  "keemail.me",
  "fastmail.us",
  "duck.com",
  "mozmail.com",
  "posteo.de",
  "mailbox.org",
  "hanmail.net",
  "sina.com",
]);

const PERSONAL_PROVIDER_BRAND_LABELS: ReadonlySet<string> = new Set([
  "yahoo",
  "hotmail",
  "outlook",
  "live",
  "msn",
]);
const COUNTRY_CODE_PATTERN = /^[a-z]{2}$/;

// These brands run a free mailbox under every country, so a listed set can never name them all.
// What follows the brand label must be com, a country code, or com or co and a country code.
const isPersonalProviderBrandVariant = (domain: string): boolean => {
  const [brandLabel = "", ...restLabels] = domain.split(".");
  if (!PERSONAL_PROVIDER_BRAND_LABELS.has(brandLabel)) return false;

  const [first = "", second] = restLabels;
  if (restLabels.length === 1) return first === "com" || COUNTRY_CODE_PATTERN.test(first);
  if (restLabels.length === 2) {
    return (first === "com" || first === "co") && COUNTRY_CODE_PATTERN.test(second ?? "");
  }
  return false;
};

export const isPersonalEmailDomain = (domain: string): boolean => {
  const normalizedDomain = domain.toLowerCase();
  return (
    PERSONAL_EMAIL_DOMAINS.has(normalizedDomain) || isPersonalProviderBrandVariant(normalizedDomain)
  );
};

// Derives the email_domain_flag for university/campus_organization submissions.
// Returns null for all other institution types (flag is not applicable).
// true = institutional domain, false = known personal-provider domain.
export const deriveEmailDomainFlag = (
  targetType: InstitutionType,
  email: string,
): boolean | null => {
  if (targetType !== "university" && targetType !== "campus_organization") return null;
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain) return null;
  return !isPersonalEmailDomain(domain);
};
