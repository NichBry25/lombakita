import { describe, expect, it } from "vitest";
import { readCvSections } from "@/server/user-profile/cv-reader-core";

const INDONESIAN_CV = [
  "Budi Santoso",
  "budi.santoso@example.com | +62 812-3456-7890",
  "linkedin.com/in/budi-santoso",
  "",
  "RINGKASAN",
  "Pengembang backend dengan pengalaman lima tahun. Hubungi budi.santoso@example.com atau +62 812-3456-7890 untuk kolaborasi.",
  "",
  "PENGALAMAN KERJA",
  "Backend Engineer di PT Maju Jaya   Jan 2022 - sekarang",
  "Membangun layanan pembayaran. Kirim laporan ke tim@seed.lombakita.local",
  "Mengelola 12 layanan.",
  "",
  "Junior Developer di CV Kecil   Mar 2019 - Des 2021",
  "Membuat situs web.",
  "",
  "PENDIDIKAN",
  "Universitas Indonesia   2018 - 2022",
  "S1 Teknik Informatika",
  "",
  "KEAHLIAN",
  "Python, Go, PostgreSQL; Docker",
  "",
  "SERTIFIKASI",
  "AWS Cloud Practitioner - Amazon Web Services   Mar 2023",
].join("\n");

const ENGLISH_CV = [
  "Jane Doe",
  "https://www.linkedin.com/in/janedoe",
  "https://github.com/janedoe",
  "https://janedoe.dev",
  "",
  "Summary",
  "Frontend engineer who likes accessible interfaces.",
  "",
  "Work Experience",
  "Software Engineer at Acme",
  "Jan 2021 - Present",
  "Built the design system.",
  "",
  "Education",
  "Stanford University",
  "BSc, Computer Science",
  "2015 - 2019",
  "",
  "Skills",
  "TypeScript, React, Node.js",
  "",
  "Licenses & Certifications",
  "Certified Kubernetes Administrator - Linux Foundation, Jun 2022",
].join("\n");

const EMAIL_IN_TEXT = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]/;

const hasPhoneRun = (value: string): boolean => {
  const runs = value.match(/\+?\(?\d[\d ().-]*\d/g) ?? [];
  return runs.some((run) => {
    const digitCount = run.replace(/\D/g, "").length;
    return digitCount >= 9 && digitCount <= 15;
  });
};

const collectStrings = (value: unknown): string[] => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectStrings);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
};

describe("readCvSections", () => {
  it("reads an Indonesian CV", () => {
    const proposal = readCvSections(INDONESIAN_CV);

    expect(Object.keys(proposal).sort()).toEqual([
      "bio",
      "certifications",
      "educations",
      "experiences",
      "skills",
      "socialLinks",
    ]);
    expect(proposal.bio).toContain("Pengembang backend dengan pengalaman lima tahun.");
    const bioAndDescriptions = [
      proposal.bio,
      ...(proposal.experiences ?? []).map((experience) => experience.description),
    ].join(" ");
    expect(bioAndDescriptions).not.toContain("budi.santoso@example.com");
    expect(bioAndDescriptions).not.toContain("tim@seed.lombakita.local");
    expect(bioAndDescriptions).not.toContain("812");

    const current = proposal.experiences?.[0];
    expect(current?.title).toBe("Backend Engineer");
    expect(current?.organizationName).toBe("PT Maju Jaya");
    expect(current?.startDate).toBe("2022-01-01");
    expect(current?.isCurrent).toBe(true);
    expect(current?.endDate).toBeNull();

    const earlier = proposal.experiences?.[1];
    expect(earlier?.startDate).toBe("2019-03-01");
    expect(earlier?.endDate).toBe("2021-12-01");
    expect(earlier?.isCurrent).toBe(false);

    const education = proposal.educations?.[0];
    expect(education?.school).toBe("Universitas Indonesia");
    expect(education?.degree).toBe("S1 Teknik Informatika");
    expect(education?.startYear).toBe(2018);
    expect(education?.endYear).toBe(2022);

    expect(proposal.skills?.map((skill) => skill.name)).toEqual([
      "Python",
      "Go",
      "PostgreSQL",
      "Docker",
    ]);
    expect(proposal.certifications).toEqual([
      {
        name: "AWS Cloud Practitioner",
        issuer: "Amazon Web Services",
        issueDate: "2023-03-01",
        expiryDate: null,
        credentialId: null,
        credentialUrl: null,
      },
    ]);
    expect(proposal.socialLinks).toEqual([
      { platform: "linkedin", url: "https://linkedin.com/in/budi-santoso" },
    ]);
  });

  it("reads an English CV", () => {
    const proposal = readCvSections(ENGLISH_CV);

    expect(proposal.socialLinks).toEqual([
      { platform: "linkedin", url: "https://www.linkedin.com/in/janedoe" },
      { platform: "github", url: "https://github.com/janedoe" },
      { platform: "website", url: "https://janedoe.dev" },
    ]);
    expect(proposal.experiences).toHaveLength(1);
    expect(proposal.experiences?.[0]?.title).toBe("Software Engineer");
    expect(proposal.experiences?.[0]?.organizationName).toBe("Acme");
    expect(proposal.experiences?.[0]?.startDate).toBe("2021-01-01");
    expect(proposal.experiences?.[0]?.isCurrent).toBe(true);
    expect(proposal.educations?.[0]).toMatchObject({
      school: "Stanford University",
      degree: "BSc",
      fieldOfStudy: "Computer Science",
      startYear: 2015,
      endYear: 2019,
    });
    expect(proposal.certifications?.[0]).toMatchObject({
      name: "Certified Kubernetes Administrator",
      issuer: "Linux Foundation",
      issueDate: "2022-06-01",
    });
    expect(proposal.bio).toBe("Frontend engineer who likes accessible interfaces.");
  });

  it("finds only what is there", () => {
    const onlySkills = readCvSections("Skills\nTypeScript, Go");

    expect(Object.keys(onlySkills)).toEqual(["skills"]);
    expect(readCvSections("Nama Saya\nSaya suka membaca buku dan menulis kode.")).toEqual({});
  });

  it("keeps what the profile now accepts", () => {
    const longSkill = "x".repeat(61);
    const sixtySkills = Array.from({ length: 60 }, (_, index) => `Skill${index}`).join(", ");
    const proposal = readCvSections(
      [
        "Pengalaman",
        "Barista",
        "Jan 2020 - Des 2020",
        "",
        "Sertifikasi",
        "Kursus Dasar Tanpa Penerbit Mar 2021",
        "",
        "Skills",
        `Python, ${longSkill}`,
      ].join("\n"),
    );

    expect(proposal.experiences).toHaveLength(1);
    expect(proposal.experiences?.[0]).toMatchObject({ title: "Barista", organizationName: null });
    expect(proposal.certifications).toHaveLength(1);
    expect(proposal.certifications?.[0]).toMatchObject({
      name: "Kursus Dasar Tanpa Penerbit",
      issuer: null,
    });
    expect(proposal.skills?.map((skill) => skill.name)).toEqual(["Python", longSkill]);
    expect(readCvSections(`Skills\nPython, ${"x".repeat(121)}`).skills).toEqual([
      { name: "Python" },
    ]);
    expect(readCvSections(`Skills\n${sixtySkills}`).skills).toHaveLength(50);
  });

  it("a certification line holding only a phone number or an email is dropped", () => {
    const proposal = readCvSections(
      ["Sertifikasi", "0812 3456 7890", "bela@seed.lombakita.local"].join("\n"),
    );

    expect(proposal.certifications).toBeUndefined();
  });

  it("never proposes a name, a phone or an email", () => {
    const proposal = readCvSections(INDONESIAN_CV);

    expect(proposal).not.toHaveProperty("displayName");
    expect(proposal).not.toHaveProperty("username");
    expect(proposal).not.toHaveProperty("location");
    const strings = collectStrings(proposal);
    expect(strings.length).toBeGreaterThan(0);
    for (const value of strings) {
      expect(value).not.toMatch(EMAIL_IN_TEXT);
      expect(hasPhoneRun(value)).toBe(false);
    }
  });
});

describe("readCvSections experience headings", () => {
  const ENTRY = "Software Engineer at Acme   Jan 2021 - Present";

  it.each([
    "EXPERIENCE",
    "Work & Leadership Experience",
    "Experiences",
    "PENGALAMAN ORGANISASI",
    "Pengalaman Magang",
    "Riwayat Kerja",
    "Internships",
    "Employment",
    "Career History",
  ])("opens the experience section at the heading %s", (heading) => {
    const proposal = readCvSections([heading, ENTRY].join("\n"));

    expect(proposal.experiences?.[0]?.title).toBe("Software Engineer");
    expect(proposal.experiences?.[0]?.organizationName).toBe("Acme");
  });

  it("keeps a sentence that mentions experience as a line, not a heading", () => {
    const proposal = readCvSections(
      ["Ringkasan", "Five years of experience building payment systems."].join("\n"),
    );

    expect(proposal.experiences).toBeUndefined();
    expect(proposal.bio).toBe("Five years of experience building payment systems.");
  });
});

describe("readCvSections layouts", () => {
  it("splits entries on date range lines when the section has no blank line", () => {
    const proposal = readCvSections(
      [
        "Experience",
        "Backend Developer at Beta",
        "Jan 2020 - Des 2021",
        "Wrote APIs.",
        "Data Analyst at Gamma",
        "Jan 2018 - Des 2019",
      ].join("\n"),
    );

    expect(proposal.experiences?.map((experience) => experience.organizationName)).toEqual([
      "Beta",
      "Gamma",
    ]);
    expect(proposal.experiences?.[0]?.description).toBe("Wrote APIs.");
  });

  it("ends a section at a heading it does not read", () => {
    const proposal = readCvSections(
      ["Skills", "Python", "REFERENSI", "Pak Budi, Direktur PT Maju"].join("\n"),
    );

    expect(proposal.skills?.map((skill) => skill.name)).toEqual(["Python"]);
  });

  it("drops a link on an email provider and keeps the first link of a platform", () => {
    const proposal = readCvSections(
      [
        "https://gmail.com/inbox",
        "https://github.com/first",
        "https://github.com/second",
        "x.com/handle",
      ].join("\n"),
    );

    expect(proposal.socialLinks).toEqual([
      { platform: "github", url: "https://github.com/first" },
      { platform: "x", url: "https://x.com/handle" },
    ]);
  });

  it("cuts the bio at a word boundary at or under 300 characters", () => {
    const words = Array.from({ length: 80 }, () => "kata").join(" ");
    const bio = readCvSections(`Ringkasan\n${words}`).bio ?? "";

    expect(bio.length).toBeLessThanOrEqual(300);
    expect(bio.endsWith("kata")).toBe(true);
  });

  it("reads certifications written one per line", () => {
    const proposal = readCvSections(
      [
        "Sertifikasi",
        "AWS Cloud Practitioner - Amazon, 2023",
        "Google Data Analytics - Google, 2022",
      ].join("\n"),
    );

    expect(proposal.certifications?.map((item) => item.name)).toEqual([
      "AWS Cloud Practitioner",
      "Google Data Analytics",
    ]);
    expect(proposal.certifications?.map((item) => item.issuer)).toEqual(["Amazon", "Google"]);
    expect(proposal.certifications?.map((item) => item.issueDate)).toEqual([
      "2023-01-01",
      "2022-01-01",
    ]);
  });

  it("leaves no stray space where an email was removed", () => {
    const proposal = readCvSections(
      ["Ringkasan", "Hubungi rina@example.com. Siap bekerja."].join("\n"),
    );

    expect(proposal.bio).toBe("Hubungi. Siap bekerja.");
  });
});

// The shortest of a few runs, so that a pause of the machine does not count.
const shortestRunMs = async (run: () => unknown): Promise<number> => {
  let shortest = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < 3; attempt++) {
    const startedAt = performance.now();
    await run();
    shortest = Math.min(shortest, performance.now() - startedAt);
  }
  return shortest;
};

// Twice the text takes about twice the time when the pattern is linear, and about four times when it
// is quadratic.
const MAX_GROWTH_FOR_DOUBLE_TEXT = 3;
const TIMING_TEST_TIMEOUT_MS = 120_000;

describe("readCvSections removing email addresses", () => {
  it.each([
    ["Hubungi a@b.test_c@d.test sekarang.", "Hubungi sekarang."],
    ["Hubungi a.b+c%d@e-f.co.test, atau x_y@z.test.", "Hubungi, atau."],
    ["Akun dev_ops@localhost dan x.y@-z tetap.", "Akun dev_ops@localhost dan x.y@-z tetap."],
    ["Alamat a@b.test@c.com tersisa.", "Alamat @c.com tersisa."],
  ])("reads %s as %s", (line, bio) => {
    expect(readCvSections(["Ringkasan", line].join("\n")).bio).toBe(bio);
  });

  // The most text one document gives.
  const LARGEST_TEXT_CHARACTERS = 100_000;

  it(
    "takes time in proportion to the length of a text with no address in it",
    async () => {
      const textOf = (length: number): string => `Ringkasan\n${"a".repeat(length)}`;
      const half = textOf(LARGEST_TEXT_CHARACTERS / 2);
      const whole = textOf(LARGEST_TEXT_CHARACTERS);

      const halfMs = await shortestRunMs(() => readCvSections(half));
      const wholeMs = await shortestRunMs(() => readCvSections(whole));

      expect(wholeMs).toBeLessThan(halfMs * MAX_GROWTH_FOR_DOUBLE_TEXT);
    },
    TIMING_TEST_TIMEOUT_MS,
  );
});

// Every string of up to `maxLength` characters of the alphabet, the empty one included.
const everyShortString = (alphabet: readonly string[], maxLength: number): string[] => {
  const all = [""];
  let longest = [""];
  for (let length = 1; length <= maxLength; length++) {
    longest = longest.flatMap((start) => alphabet.map((character) => `${start}${character}`));
    all.push(...longest);
  }
  return all;
};

// The line that held the date range of an entry is tidied, and as the entry's second line it is the
// description. The blank line keeps both lines in one entry.
const tidiedDescriptionOf = (holder: string): string | null => {
  const text = ["Pengalaman", "Engineer at Acme", holder, "", "Akhir"].join("\n");
  return readCvSections(text).experiences?.[0]?.description ?? null;
};

const linkReadFrom = (link: string): string | undefined =>
  readCvSections(link).socialLinks?.[0]?.url;

describe("readCvSections tidying the ends of a line and of a link", () => {
  // Patterns that try every start of a run. The reader's own must remove the same text.
  const EVERY_START_EDGE_SEPARATORS = /^[\s|,;:–-]+|[\s|,;:–-]+$/g;
  const EVERY_START_TRAILING_PUNCTUATION = /[.,;:!?]+$/;

  const tidiedByEveryStart = (line: string): string =>
    line
      .replace(/\(\s*\)|\[\s*\]/g, " ")
      .replace(/\s{2,}/g, " ")
      .replace(EVERY_START_EDGE_SEPARATORS, "")
      .trim();

  it("tidies every short string around a date range as before", () => {
    const alphabet = [" ", "|", ",", ";", ":", "-", "–", "a", "(", ")"];

    for (const around of everyShortString(alphabet, 4)) {
      const holder = `${around} 2020 - 2021 ${around}`;
      const expected = tidiedByEveryStart(`${around}   ${around}`) || null;

      expect(tidiedDescriptionOf(holder), JSON.stringify(holder)).toBe(expected);
    }
  });

  it("cuts the punctuation after a link of every short ending as before", () => {
    const alphabet = [".", ",", ";", ":", "!", "?", "a", "/"];

    for (const ending of everyShortString(alphabet, 4)) {
      const link = `https://situs.test/x${ending}`;
      const expected = link.replace(EVERY_START_TRAILING_PUNCTUATION, "");

      expect(linkReadFrom(link), link).toBe(expected);
    }
  });

  it.each([
    ["Jakarta, Indonesia | 2020 - 2021", "Jakarta, Indonesia"],
    ["2020 - 2021 – Tim inti (5 orang);", "Tim inti (5 orang)"],
    ["Divisi Acara - 2020 - 2021", "Divisi Acara"],
    ["Relawan (2020 - 2021)", "Relawan"],
    ["- Panitia pusat, Bandung: 2020 - 2021 |", "Panitia pusat, Bandung"],
  ])("tidies the CV line %s", (holder, description) => {
    expect(tidiedDescriptionOf(holder)).toBe(description);
  });

  it.each([
    ["Portofolio: https://budi.dev/karya.", "https://budi.dev/karya"],
    ["LinkedIn: linkedin.com/in/budi-santoso;", "https://linkedin.com/in/budi-santoso"],
    ["Kode saya (github.com/budi)!!", "https://github.com/budi"],
    ["https://budi.dev/a.b/c?d=1...", "https://budi.dev/a.b/c?d=1"],
  ])("reads the link of the CV line %s", (line, url) => {
    expect(linkReadFrom(line)).toBe(url);
  });
});
