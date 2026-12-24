// Reads the text of a CV into the profile sections it can find. Pure: text in, proposal out, no
// I/O. It never proposes a name, phone number or email, and every item it keeps has passed the
// input parser of its collection, so an item the import would refuse never reaches the candidate.

import { MAX_BIO_LENGTH } from "@/server/user-profile/profile-core";
import {
  MAX_DESCRIPTION,
  MAX_ENTRIES_PER_COLLECTION,
  MAX_ORG_TEXT,
  MAX_SHORT_TEXT,
  MAX_SKILL_NAME,
  MAX_URL_LENGTH,
  parseCertificationInput,
  parseEducationInput,
  parseExperienceInput,
  parseSkillInput,
  parseSocialLinkInput,
  type SocialPlatform,
} from "@/server/user-profile/profile-collections-core";

export type CvExperienceItem = {
  title: string;
  organizationName: string | null;
  location: null;
  startDate: string | null;
  endDate: string | null;
  isCurrent: boolean;
  description: string | null;
};

export type CvEducationItem = {
  school: string;
  degree: string | null;
  fieldOfStudy: string | null;
  startYear: number | null;
  endYear: number | null;
  description: string | null;
};

export type CvSkillItem = { name: string };

export type CvCertificationItem = {
  name: string;
  issuer: string | null;
  issueDate: string | null;
  expiryDate: null;
  credentialId: null;
  credentialUrl: null;
};

export type CvSocialLinkItem = { platform: SocialPlatform; url: string };

export type CvProposal = {
  bio?: string;
  experiences?: CvExperienceItem[];
  educations?: CvEducationItem[];
  skills?: CvSkillItem[];
  certifications?: CvCertificationItem[];
  socialLinks?: CvSocialLinkItem[];
};

// ---------------------------------------------------------------------------
// Headings
// ---------------------------------------------------------------------------

type SectionKey = "bio" | "experiences" | "educations" | "skills" | "certifications";

const SECTION_HEADINGS: Record<SectionKey, readonly string[]> = {
  bio: [
    "ringkasan",
    "ringkasan diri",
    "tentang saya",
    "profil",
    "profil singkat",
    "summary",
    "profile",
    "about me",
    "about",
  ],
  experiences: [
    "pengalaman",
    "pengalaman kerja",
    "riwayat pekerjaan",
    "pengalaman profesional",
    "experience",
    "work experience",
    "professional experience",
    "employment history",
  ],
  educations: ["pendidikan", "riwayat pendidikan", "education", "academic background"],
  skills: ["keahlian", "keterampilan", "kemampuan", "skills", "technical skills"],
  certifications: [
    "sertifikasi",
    "sertifikat",
    "lisensi dan sertifikasi",
    "certifications",
    "certificates",
    "licenses and certifications",
    "licenses & certifications",
  ],
};

const OTHER_HEADINGS: readonly string[] = [
  "organisasi",
  "proyek",
  "projects",
  "penghargaan",
  "awards",
  "bahasa",
  "languages",
  "referensi",
  "references",
  "kontak",
  "contact",
  "hobi",
  "interests",
];

const MAX_OTHER_HEADING_WORDS = 4;

const headingText = (line: string): string => line.trim().toLowerCase().replace(/:$/, "").trim();

// Words that make a short heading an experience heading wherever they sit in it, so headings such
// as "Work & Leadership Experience", "Pengalaman Organisasi" or "Internships" open the section too.
const EXPERIENCE_HEADING_WORDS: readonly string[] = [
  "experience",
  "experiences",
  "pengalaman",
  "employment",
  "work history",
  "career",
  "karier",
  "karir",
  "riwayat pekerjaan",
  "riwayat kerja",
  "internship",
  "internships",
  "magang",
  "professional background",
];

const exactSectionForHeading = (text: string): SectionKey | null => {
  const sectionKeys = Object.keys(SECTION_HEADINGS) as SectionKey[];
  return sectionKeys.find((key) => SECTION_HEADINGS[key].includes(text)) ?? null;
};

// A short title-cased or capitalised line holding an experience word, matched as whole words.
const isExperienceHeading = (line: string, text: string): boolean => {
  if (line.split(/\s+/).length > MAX_OTHER_HEADING_WORDS) return false;
  if (!isTitleCaseOrAllCapitals(line)) return false;
  return EXPERIENCE_HEADING_WORDS.some((word) =>
    new RegExp(`(^|[^a-z])${word}([^a-z]|$)`).test(text),
  );
};

const sectionForHeading = (line: string): SectionKey | null => {
  const text = headingText(line);
  const exact = exactSectionForHeading(text);
  if (exact !== null) return exact;
  return isExperienceHeading(line.trim(), text) ? "experiences" : null;
};

const isTitleCaseOrAllCapitals = (line: string): boolean => {
  if (line === line.toUpperCase()) return true;
  return line.split(/\s+/).every((word) => word.charAt(0) === word.charAt(0).toUpperCase());
};

const isOtherHeading = (line: string): boolean => {
  const wordCount = line.split(/\s+/).length;
  if (wordCount > MAX_OTHER_HEADING_WORDS) return false;
  if (!isTitleCaseOrAllCapitals(line)) return false;
  return OTHER_HEADINGS.includes(headingText(line));
};

const normalizeLines = (text: string): string[] =>
  text.split(/\r\n|\r|\n/).map((line) =>
    line
      .replace(/[ \t\f​]/g, " ")
      .replace(/ {2,}/g, " ")
      .trim(),
  );

// A section runs from its heading to the next heading; a heading that starts no section of ours
// still ends the current one. A heading that appears twice continues its section after a blank line.
const collectSectionLines = (lines: string[]): Partial<Record<SectionKey, string[]>> => {
  const sections: Partial<Record<SectionKey, string[]>> = {};
  let current: SectionKey | null = null;
  for (const line of lines) {
    const heading = sectionForHeading(line);
    if (heading !== null) {
      current = heading;
      const existing = sections[heading];
      // Added in place: a copy at each repeat would cost time in the square of the repeats.
      if (existing) existing.push("");
      else sections[heading] = [];
      continue;
    }
    if (isOtherHeading(line)) {
      current = null;
      continue;
    }
    if (current !== null) sections[current]?.push(line);
  }
  return sections;
};

// ---------------------------------------------------------------------------
// Removing what must never be proposed
// ---------------------------------------------------------------------------

// The domain is optional, so a run of address characters with no address in it is consumed by one
// match instead of being tried again from each of its characters.
const EMAIL_CANDIDATE_PATTERN = /[A-Za-z0-9._%+-]+(@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)?/g;
const PHONE_CANDIDATE_PATTERN = /\+?\(?\d[\d ().-]*\d/g;
const MIN_PHONE_DIGITS = 9;
const MAX_PHONE_DIGITS = 15;

const isPhoneNumber = (candidate: string): boolean => {
  const digitCount = candidate.replace(/\D/g, "").length;
  return digitCount >= MIN_PHONE_DIGITS && digitCount <= MAX_PHONE_DIGITS;
};

const removeEmailsAndPhones = (text: string): string => {
  const withoutEmails = text.replace(
    EMAIL_CANDIDATE_PATTERN,
    (candidate, domain: string | undefined) => (domain ? " " : candidate),
  );
  const withoutPhones = withoutEmails.replace(PHONE_CANDIDATE_PATTERN, (candidate) =>
    isPhoneNumber(candidate) ? " " : candidate,
  );
  const collapsed = withoutPhones.replace(/\s{2,}/g, " ").trim();
  const removedSomething = withoutPhones !== text;
  return removedSomething ? collapsed.replace(/ ([.,;:!?])/g, "$1") : collapsed;
};

const containsEmailOrPhone = (text: string): boolean => removeEmailsAndPhones(text) !== text;

const cleanText = (text: string, maxLength: number): string =>
  removeEmailsAndPhones(text).slice(0, maxLength).trim();

const cleanOptionalText = (text: string, maxLength: number): string | null => {
  const cleaned = cleanText(text, maxLength);
  return cleaned === "" ? null : cleaned;
};

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MONTH_NUMBER: Record<string, number> = {
  jan: 1,
  januari: 1,
  january: 1,
  feb: 2,
  februari: 2,
  february: 2,
  mar: 3,
  maret: 3,
  march: 3,
  apr: 4,
  april: 4,
  mei: 5,
  may: 5,
  jun: 6,
  juni: 6,
  june: 6,
  jul: 7,
  juli: 7,
  july: 7,
  agu: 8,
  agustus: 8,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
  dec: 12,
  december: 12,
};

const MONTH_WORDS = Object.keys(MONTH_NUMBER)
  .sort((a, b) => b.length - a.length)
  .join("|");

// One date: "Jan 2022", "01/2022" or "2022". Group names carry a suffix so a range can hold two.
const dateSource = (suffix: string): string =>
  `(?:(?<month${suffix}>${MONTH_WORDS})\\.?,?\\s*(?<monthYear${suffix}>\\d{4})` +
  `|(?<slashMonth${suffix}>0?[1-9]|1[0-2])\\s*\\/\\s*(?<slashYear${suffix}>\\d{4})` +
  `|(?<year${suffix}>(?:19|20)\\d{2}))(?!\\d)`;

const RANGE_SEPARATOR = "(?:-|–|s\\/d|sampai|to)";
const CURRENT_WORDS = "(?<current>sekarang|saat ini|present|now)";

const RANGE_PATTERN = new RegExp(
  `(?<![\\w])${dateSource("Start")}\\s*${RANGE_SEPARATOR}\\s*(?:${dateSource("End")}|${CURRENT_WORDS})(?![\\w])`,
  "i",
);
const SINGLE_DATE_PATTERN = new RegExp(`(?<![\\w])${dateSource("Start")}`, "i");

type DatePoint = { year: number; month: number | null };
type DateSpan = { index: number; length: number };
type DateRange = DateSpan & { start: DatePoint; end: DatePoint | null; isCurrent: boolean };
type SingleDate = DateSpan & { point: DatePoint };

const pointFromGroups = (
  groups: Record<string, string | undefined>,
  suffix: string,
): DatePoint | null => {
  const monthWord = groups[`month${suffix}`];
  if (monthWord) {
    return {
      year: Number(groups[`monthYear${suffix}`]),
      month: MONTH_NUMBER[monthWord.toLowerCase()] ?? null,
    };
  }
  const slashMonth = groups[`slashMonth${suffix}`];
  if (slashMonth) {
    return { year: Number(groups[`slashYear${suffix}`]), month: Number(slashMonth) };
  }
  const year = groups[`year${suffix}`];
  if (year) return { year: Number(year), month: null };
  return null;
};

const findDateRange = (line: string): DateRange | null => {
  const match = RANGE_PATTERN.exec(line);
  if (!match?.groups) return null;
  const start = pointFromGroups(match.groups, "Start");
  if (start === null) return null;
  const isCurrent = Boolean(match.groups.current);
  const end = isCurrent ? null : pointFromGroups(match.groups, "End");
  return { index: match.index, length: match[0].length, start, end, isCurrent };
};

const findSingleDate = (line: string): SingleDate | null => {
  const match = SINGLE_DATE_PATTERN.exec(line);
  if (!match?.groups) return null;
  const point = pointFromGroups(match.groups, "Start");
  if (point === null) return null;
  return { index: match.index, length: match[0].length, point };
};

const toIsoDate = (point: DatePoint): string => {
  const month = String(point.month ?? 1).padStart(2, "0");
  return `${point.year}-${month}-01`;
};

// The lookbehind lets a trailing run start only at its first character, so a long run inside a line is
// read once and not again from each of its characters.
const EDGE_SEPARATORS = /^[\s|,;:–-]+|(?<![\s|,;:–-])[\s|,;:–-]+$/g;

const tidyLine = (line: string): string =>
  line
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(EDGE_SEPARATORS, "")
    .trim();

const removeSpan = (line: string, span: DateSpan): string =>
  tidyLine(`${line.slice(0, span.index)} ${line.slice(span.index + span.length)}`);

const isDateOnlyRangeLine = (line: string): boolean => {
  const range = findDateRange(line);
  return range !== null && removeSpan(line, range) === "";
};

// Removes the first date range found in the entry from the line that holds it, and drops lines the
// removal leaves empty.
const takeDateRange = (lines: string[]): { lines: string[]; range: DateRange | null } => {
  const holderIndex = lines.findIndex((line) => findDateRange(line) !== null);
  if (holderIndex === -1) return { lines: lines.filter((line) => line !== ""), range: null };
  const range = findDateRange(lines[holderIndex] ?? "") as DateRange;
  const remaining = lines.map((line, index) =>
    index === holderIndex ? removeSpan(line, range) : line,
  );
  return { lines: remaining.filter((line) => line !== ""), range };
};

// The first date of a line. A range counts through its start, and the whole range is the span.
const findFirstDate = (line: string): { span: DateSpan; point: DatePoint } | null => {
  const range = findDateRange(line);
  const single = findSingleDate(line);
  if (range !== null && (single === null || range.index <= single.index)) {
    return { span: range, point: range.start };
  }
  if (single !== null) return { span: single, point: single.point };
  return null;
};

// Removes the first date found in the entry from the line that holds it, and drops lines the
// removal leaves empty.
const takeFirstDate = (lines: string[]): { lines: string[]; point: DatePoint | null } => {
  const holderIndex = lines.findIndex((line) => findFirstDate(line) !== null);
  if (holderIndex === -1) return { lines: lines.filter((line) => line !== ""), point: null };
  const found = findFirstDate(lines[holderIndex] ?? "") as { span: DateSpan; point: DatePoint };
  const remaining = lines.map((line, index) =>
    index === holderIndex ? removeSpan(line, found.span) : line,
  );
  return { lines: remaining.filter((line) => line !== ""), point: found.point };
};

// ---------------------------------------------------------------------------
// Entries
// ---------------------------------------------------------------------------

const trimBlankEdges = (lines: string[]): string[] => {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === "") start++;
  while (end > start && lines[end - 1] === "") end--;
  return lines.slice(start, end);
};

const splitOnBlankLines = (lines: string[]): string[][] => {
  const entries: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line === "") {
      if (current.length > 0) entries.push(current);
      current = [];
      continue;
    }
    current.push(line);
  }
  if (current.length > 0) entries.push(current);
  return entries;
};

// A line holding a date range and other text starts an entry. A line holding only the range is
// placed by where the section's first range line sits: on the first line the entry starts at it,
// on the second line the range sits under the entry's title and the entry starts at the title, and
// further down the range closes its entry and the next entry starts after it.
const entryStartIndexes = (lines: string[]): number[] => {
  const firstRangeIndex = lines.findIndex((line) => findDateRange(line) !== null);
  const starts = new Set<number>();
  lines.forEach((line, index) => {
    if (findDateRange(line) === null) return;
    if (!isDateOnlyRangeLine(line) || firstRangeIndex === 0) {
      starts.add(index);
    } else if (firstRangeIndex === 1) {
      starts.add(index - 1);
    } else if (index + 1 < lines.length) {
      starts.add(index + 1);
    }
  });
  return [...starts].sort((a, b) => a - b);
};

const splitOnDateRangeLines = (lines: string[]): string[][] => {
  const starts = entryStartIndexes(lines);
  if (starts.length === 0) return [lines];
  const boundaries = [...new Set([0, ...starts, lines.length])];
  const entries: string[][] = [];
  for (let at = 0; at < boundaries.length - 1; at++) {
    entries.push(lines.slice(boundaries[at], boundaries[at + 1]));
  }
  return entries;
};

const splitIntoEntries = (sectionLines: string[]): string[][] => {
  const lines = trimBlankEdges(sectionLines);
  if (lines.includes("")) return splitOnBlankLines(lines);
  return splitOnDateRangeLines(lines);
};

type Separator = string;

// Splits at the earliest of the separators; the part after it is everything that follows.
const splitAtFirstSeparator = (
  line: string,
  separators: readonly Separator[],
): { before: string; after: string } | null => {
  const lowered = line.toLowerCase();
  let earliest: { index: number; length: number } | null = null;
  for (const separator of separators) {
    const index = lowered.indexOf(separator);
    if (index === -1) continue;
    if (earliest === null || index < earliest.index) {
      earliest = { index, length: separator.length };
    }
  }
  if (earliest === null) return null;
  const before = line.slice(0, earliest.index).trim();
  const after = line.slice(earliest.index + earliest.length).trim();
  if (before === "" || after === "") return null;
  return { before, after };
};

const keepIfValid = <Item>(item: Item, parse: (payload: unknown) => unknown): Item | null => {
  try {
    parse(item);
    return item;
  } catch {
    return null;
  }
};

const isPresent = <Item>(item: Item | null): item is Item => item !== null;

const readValidItems = <Item>(
  entries: string[][],
  readEntry: (entryLines: string[]) => Item | null,
  parse: (payload: unknown) => unknown,
): Item[] =>
  entries
    .map((entryLines) => readEntry(entryLines))
    .filter(isPresent)
    .map((item) => keepIfValid(item, parse))
    .filter(isPresent)
    .slice(0, MAX_ENTRIES_PER_COLLECTION);

// ---------------------------------------------------------------------------
// Experiences
// ---------------------------------------------------------------------------

const EXPERIENCE_SEPARATORS: readonly Separator[] = [" di ", " at ", " - ", " | ", ", "];

const readExperience = (entryLines: string[]): CvExperienceItem | null => {
  const { lines, range } = takeDateRange(entryLines);
  const [firstLine, ...otherLines] = lines;
  if (firstLine === undefined) return null;

  const split = splitAtFirstSeparator(firstLine, EXPERIENCE_SEPARATORS);
  const title = split ? split.before : firstLine;
  const organization = split ? split.after : (otherLines[0] ?? "");
  const descriptionLines = split ? otherLines : otherLines.slice(1);
  const description = descriptionLines.map((line) => removeEmailsAndPhones(line)).filter(Boolean);

  return {
    title: cleanText(title, MAX_SHORT_TEXT),
    organizationName: cleanOptionalText(organization, MAX_ORG_TEXT),
    location: null,
    startDate: range ? toIsoDate(range.start) : null,
    endDate: range?.end ? toIsoDate(range.end) : null,
    isCurrent: range?.isCurrent ?? false,
    description: cleanOptionalText(description.join("\n"), MAX_DESCRIPTION),
  };
};

// ---------------------------------------------------------------------------
// Educations
// ---------------------------------------------------------------------------

const DEGREE_SEPARATORS: readonly Separator[] = [" - ", ", ", " in "];

const readEducation = (entryLines: string[]): CvEducationItem | null => {
  const { lines, range } = takeDateRange(entryLines);
  const [school, degreeLine, ...otherLines] = lines;
  if (school === undefined) return null;

  const degreeSplit = degreeLine ? splitAtFirstSeparator(degreeLine, DEGREE_SEPARATORS) : null;
  const degree = degreeSplit ? degreeSplit.before : (degreeLine ?? "");
  const fieldOfStudy = degreeSplit ? degreeSplit.after : "";
  const description = otherLines.map((line) => removeEmailsAndPhones(line)).filter(Boolean);

  return {
    school: cleanText(school, MAX_SHORT_TEXT),
    degree: cleanOptionalText(degree, MAX_SHORT_TEXT),
    fieldOfStudy: cleanOptionalText(fieldOfStudy, MAX_SHORT_TEXT),
    startYear: range ? range.start.year : null,
    endYear: range?.end ? range.end.year : null,
    description: cleanOptionalText(description.join("\n"), MAX_DESCRIPTION),
  };
};

// ---------------------------------------------------------------------------
// Certifications
// ---------------------------------------------------------------------------

const CERTIFICATION_SEPARATORS: readonly Separator[] = [" - ", " | ", " oleh ", " by ", ", "];

// A certifications list is usually one certificate per line, so a section with no blank line is
// read line by line instead of by date ranges.
const splitIntoCertificationEntries = (sectionLines: string[]): string[][] => {
  const lines = trimBlankEdges(sectionLines);
  if (lines.includes("")) return splitOnBlankLines(lines);
  return lines.map((line) => [line]);
};

const readCertification = (entryLines: string[]): CvCertificationItem | null => {
  const { lines, point } = takeFirstDate(entryLines);
  const [firstLine] = lines;
  if (firstLine === undefined) return null;

  const split = splitAtFirstSeparator(firstLine, CERTIFICATION_SEPARATORS);
  const name = cleanText(split ? split.before : firstLine, MAX_SHORT_TEXT);
  if (name === "") return null;

  return {
    name,
    issuer: split ? cleanOptionalText(split.after, MAX_SHORT_TEXT) : null,
    issueDate: point ? toIsoDate(point) : null,
    expiryDate: null,
    credentialId: null,
    credentialUrl: null,
  };
};

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

const SKILL_DELIMITERS = /[,;•·▪*]|\s\|\s|(?:^|\s)-(?:\s|$)/;

const readSkills = (sectionLines: string[]): CvSkillItem[] => {
  const seenNames = new Set<string>();
  const skills: CvSkillItem[] = [];
  const names = sectionLines.flatMap((line) => line.split(SKILL_DELIMITERS));
  for (const rawName of names) {
    const name = removeEmailsAndPhones(rawName);
    if (name === "" || name.length > MAX_SKILL_NAME) continue;
    const key = name.toLowerCase();
    if (seenNames.has(key)) continue;
    const skill = keepIfValid({ name }, parseSkillInput);
    if (skill === null) continue;
    seenNames.add(key);
    skills.push(skill);
  }
  return skills.slice(0, MAX_ENTRIES_PER_COLLECTION);
};

// ---------------------------------------------------------------------------
// Bio
// ---------------------------------------------------------------------------

const cutAtWordBoundary = (text: string, maxLength: number): string => {
  if (text.length <= maxLength) return text;
  const hardCut = text.slice(0, maxLength);
  const lastSpace = hardCut.lastIndexOf(" ");
  const cut = lastSpace > 0 ? hardCut.slice(0, lastSpace) : hardCut;
  return cut.trim();
};

const readBio = (sectionLines: string[]): string => {
  const joined = sectionLines.filter((line) => line !== "").join(" ");
  return cutAtWordBoundary(removeEmailsAndPhones(joined), MAX_BIO_LENGTH);
};

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const KNOWN_PLATFORM_HOSTS: ReadonlyArray<{ host: string; platform: SocialPlatform }> = [
  { host: "linkedin.com", platform: "linkedin" },
  { host: "github.com", platform: "github" },
  { host: "instagram.com", platform: "instagram" },
  { host: "x.com", platform: "x" },
  { host: "twitter.com", platform: "x" },
];

const EMAIL_PROVIDER_HOSTS: readonly string[] = [
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.id",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "gmx.com",
  "mail.com",
];

// A known host with a path, with or without a scheme, or any http(s) URL.
const LINK_PATTERN =
  /(?<![\w@.-])(?:https?:\/\/)?(?:[a-z0-9-]+\.)?(?:linkedin\.com|github\.com|instagram\.com|x\.com|twitter\.com)\/[^\s<>"')\]]+|https?:\/\/[^\s<>"')\]]+/gi;
// The lookbehind has the same purpose as the one of EDGE_SEPARATORS.
const TRAILING_PUNCTUATION = /(?<![.,;:!?])[.,;:!?]+$/;

const hostMatches = (hostname: string, domain: string): boolean =>
  hostname === domain || hostname.endsWith(`.${domain}`);

const platformForHost = (hostname: string): SocialPlatform => {
  const known = KNOWN_PLATFORM_HOSTS.find(({ host }) => hostMatches(hostname, host));
  return known ? known.platform : "website";
};

const toLinkItem = (rawLink: string): CvSocialLinkItem | null => {
  const withoutPunctuation = rawLink.replace(TRAILING_PUNCTUATION, "");
  const url = /^https?:\/\//i.test(withoutPunctuation)
    ? withoutPunctuation
    : `https://${withoutPunctuation}`;
  const cutUrl = url.slice(0, MAX_URL_LENGTH);
  if (containsEmailOrPhone(cutUrl)) return null;
  let hostname: string;
  try {
    hostname = new URL(cutUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  if (EMAIL_PROVIDER_HOSTS.some((provider) => hostMatches(hostname, provider))) return null;
  return keepIfValid({ platform: platformForHost(hostname), url: cutUrl }, parseSocialLinkInput);
};

const readLinks = (text: string): CvSocialLinkItem[] => {
  const firstPerPlatform = new Map<SocialPlatform, CvSocialLinkItem>();
  for (const match of text.matchAll(LINK_PATTERN)) {
    const item = toLinkItem(match[0]);
    if (item === null || firstPerPlatform.has(item.platform)) continue;
    firstPerPlatform.set(item.platform, item);
  }
  return [...firstPerPlatform.values()];
};

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export const readCvSections = (text: string): CvProposal => {
  const lines = normalizeLines(text);
  const sections = collectSectionLines(lines);
  const proposal: CvProposal = {};

  const bio = readBio(sections.bio ?? []);
  if (bio !== "") proposal.bio = bio;

  const experiences = readValidItems(
    splitIntoEntries(sections.experiences ?? []),
    readExperience,
    parseExperienceInput,
  );
  if (experiences.length > 0) proposal.experiences = experiences;

  const educations = readValidItems(
    splitIntoEntries(sections.educations ?? []),
    readEducation,
    parseEducationInput,
  );
  if (educations.length > 0) proposal.educations = educations;

  const skills = readSkills(sections.skills ?? []);
  if (skills.length > 0) proposal.skills = skills;

  const certifications = readValidItems(
    splitIntoCertificationEntries(sections.certifications ?? []),
    readCertification,
    parseCertificationInput,
  );
  if (certifications.length > 0) proposal.certifications = certifications;

  const socialLinks = readLinks(lines.join("\n"));
  if (socialLinks.length > 0) proposal.socialLinks = socialLinks;

  return proposal;
};
