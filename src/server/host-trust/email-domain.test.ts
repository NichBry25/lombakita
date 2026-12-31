// @vitest-environment node

import { describe, expect, it } from "vitest";
import disposableEmailDomains from "./disposable-email-domains.json";
import {
  extractEmailDomain,
  holdsOnlyPrintableAscii,
  isFreeOrThrowawayEmailDomain,
  isNeverOrganizationEmailDomain,
  isUnderPrivateSuffix,
  organizationDomainOf,
  registrableDomainOf,
} from "./email-domain";
import {
  PERSONAL_EMAIL_DOMAINS,
  isPersonalEmailDomain,
} from "@/server/institution-verification/verification-requirements";

const EXPECTED_FREE_PROVIDERS = [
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
];

describe("email domains", () => {
  it("reads the lower-cased domain after the one @", () => {
    expect(extractEmailDomain("Budi@Acme.Example")).toBe("acme.example");
    expect(extractEmailDomain("budi@Sub.Acme.example")).toBe("sub.acme.example");
  });

  it("returns no domain for an address without exactly one @ or with nothing after it", () => {
    expect(extractEmailDomain("budi.acme.example")).toBeNull();
    expect(extractEmailDomain("a@b@acme.example")).toBeNull();
    expect(extractEmailDomain("budi@")).toBeNull();
  });

  it("reads no domain when a label is empty or the domain has one label", () => {
    expect(extractEmailDomain("x@gmail.com.")).toBeNull();
    expect(extractEmailDomain("x@acme..example")).toBeNull();
    expect(extractEmailDomain("budi@localhost")).toBeNull();
  });

  it("reads no domain from a domain with a character outside ASCII letters, digits and hyphens", () => {
    expect(extractEmailDomain("budi@bücher.example")).toBeNull();
    expect(extractEmailDomain("budi@acme_corp.example")).toBeNull();
  });

  it("still reads a subdomain of an organization domain as an organization domain", () => {
    expect(extractEmailDomain("a@sub.acme.example")).toBe("sub.acme.example");
    expect(isFreeOrThrowawayEmailDomain("sub.acme.example")).toBe(false);
  });

  it("tells printable ASCII text from text with any other character", () => {
    expect(holdsOnlyPrintableAscii("budi@acme.example")).toBe(true);
    expect(holdsOnlyPrintableAscii("Budİ@acme.example")).toBe(false);
    expect(holdsOnlyPrintableAscii("budi\u00a0@acme.example")).toBe(false);
    expect(holdsOnlyPrintableAscii("budi\t@acme.example")).toBe(false);
  });

  it("lists exactly the free providers the trust rules name", () => {
    expect([...PERSONAL_EMAIL_DOMAINS]).toEqual(EXPECTED_FREE_PROVIDERS);
  });

  it("treats every free provider as free", () => {
    for (const domain of PERSONAL_EMAIL_DOMAINS) {
      expect(isFreeOrThrowawayEmailDomain(domain)).toBe(true);
    }
    expect(isFreeOrThrowawayEmailDomain("GMAIL.COM")).toBe(true);
  });

  it("treats a subdomain of a free provider as free", () => {
    expect(isFreeOrThrowawayEmailDomain("mx.gmail.com")).toBe(true);
    expect(isFreeOrThrowawayEmailDomain("a.b.yahoo.co.id")).toBe(true);
  });

  it.each([
    "yahoo.fr",
    "yahoo.com.sg",
    "yahoo.com.au",
    "hotmail.co.uk",
    "hotmail.fr",
    "live.co.uk",
    "outlook.de",
    "msn.com",
    "mail.yahoo.fr",
  ])("treats %s, a free mailbox of a brand variant, as free", (domain) => {
    expect(isFreeOrThrowawayEmailDomain(domain)).toBe(true);
  });

  it.each(["yahoo.org", "yahoo-corp.com", "hotmail.example.com", "live.nl.example.org", "acme.fr"])(
    "does not treat %s as free",
    (domain) => {
      expect(isFreeOrThrowawayEmailDomain(domain)).toBe(false);
    },
  );

  it("reads outlook.edu.pl as throwaway from the vendored list and not as a free brand variant", () => {
    expect(isPersonalEmailDomain("outlook.edu.pl")).toBe(false);
    expect(isFreeOrThrowawayEmailDomain("outlook.edu.pl")).toBe(true);
  });

  it("treats a vendored throwaway domain and its subdomains as throwaway", () => {
    const [firstThrowawayDomain] = disposableEmailDomains;
    if (!firstThrowawayDomain) throw new Error("The vendored list is empty");

    expect(isFreeOrThrowawayEmailDomain(firstThrowawayDomain)).toBe(true);
    expect(isFreeOrThrowawayEmailDomain(`mx.${firstThrowawayDomain}`)).toBe(true);
  });

  it("does not treat an organization domain as free", () => {
    expect(isFreeOrThrowawayEmailDomain("acme.example")).toBe(false);
    expect(isFreeOrThrowawayEmailDomain("ui.ac.id")).toBe(false);
    expect(isFreeOrThrowawayEmailDomain("co.id")).toBe(false);
    expect(isFreeOrThrowawayEmailDomain("gmail.com.acme.example")).toBe(false);
  });

  it.each(["seed.lombakita.local", "x.invalid", "intranet.localhost"])(
    "never reads %s as an organization domain",
    (domain) => {
      expect(isNeverOrganizationEmailDomain(domain)).toBe(true);
      expect(isFreeOrThrowawayEmailDomain(domain)).toBe(false);
    },
  );

  it("still reads a domain under example or test as an organization domain", () => {
    expect(isNeverOrganizationEmailDomain("acme.example")).toBe(false);
    expect(isNeverOrganizationEmailDomain("example.test")).toBe(false);
    expect(isNeverOrganizationEmailDomain("gmail.com")).toBe(true);
    expect(isNeverOrganizationEmailDomain("Seed.Lombakita.LOCAL")).toBe(true);
  });

  it("reads only the last label, so a reserved word in front stays an organization domain", () => {
    expect(isNeverOrganizationEmailDomain("local.gov.uk")).toBe(false);
    expect(isNeverOrganizationEmailDomain("localhost.co.id")).toBe(false);
  });

  it("holds the vendored list as unique lower-case domains", () => {
    expect(disposableEmailDomains.length).toBeGreaterThan(0);
    for (const domain of disposableEmailDomains) {
      expect(domain).toBe(domain.trim().toLowerCase());
      expect(domain).toContain(".");
      expect(domain).not.toContain("@");
    }
    expect(new Set(disposableEmailDomains).size).toBe(disposableEmailDomains.length);
  });

  it("reads the organization's registered domain under a second-level suffix", () => {
    expect(organizationDomainOf("a1.univ.ac.id")).toBe("univ.ac.id");
    expect(organizationDomainOf("univ.ac.id")).toBe("univ.ac.id");
  });

  it("reads the last two labels of a domain under any other suffix", () => {
    expect(organizationDomainOf("sub.acme.example")).toBe("acme.example");
    expect(organizationDomainOf("acme.example")).toBe("acme.example");
  });

  it("keeps two organizations under one second-level suffix apart", () => {
    expect(organizationDomainOf("fakultas.univ.edu.vn")).toBe("univ.edu.vn");
    expect(organizationDomainOf("kampus.edu.vn")).toBe("kampus.edu.vn");
  });

  it("keeps two organizations under a suffix that only the public suffix list knows apart", () => {
    expect(organizationDomainOf("a.eu.org")).toBe("a.eu.org");
    expect(organizationDomainOf("b.eu.org")).toBe("b.eu.org");
    expect(organizationDomainOf("m.a.eu.org")).toBe("a.eu.org");
    expect(organizationDomainOf("x.pe.kr")).toBe("x.pe.kr");
    expect(organizationDomainOf("y.pe.kr")).toBe("y.pe.kr");
  });

  it("treats the private suffixes of the list as suffixes", () => {
    expect(organizationDomainOf("alpha.github.io")).toBe("alpha.github.io");
    expect(organizationDomainOf("beta.github.io")).toBe("beta.github.io");
    expect(organizationDomainOf("www.alpha.github.io")).toBe("alpha.github.io");
  });

  it("returns a public suffix that stands alone as itself", () => {
    expect(organizationDomainOf("ac.id")).toBe("ac.id");
    expect(organizationDomainOf("eu.org")).toBe("eu.org");
    expect(organizationDomainOf("co.id")).toBe("co.id");
  });

  it.each([
    "ac.id",
    "co.id",
    "or.id",
    "go.id",
    "sch.id",
    "net.id",
    "web.id",
    "my.id",
    "biz.id",
    "mil.id",
    "ponpes.id",
    "desa.id",
    "co.uk",
    "ac.uk",
    "org.uk",
    "gov.uk",
    "com.au",
    "net.au",
    "org.au",
    "edu.au",
    "co.jp",
    "ac.jp",
    "com.sg",
    "edu.sg",
    "com.my",
    "edu.my",
  ])(
    "reads an organization under the former hand-listed suffix %s as the name in front of it",
    (suffix) => {
      expect(registrableDomainOf(suffix)).toBeNull();
      expect(organizationDomainOf(`mail.acme.${suffix}`)).toBe(`acme.${suffix}`);
      expect(organizationDomainOf(`other.${suffix}`)).toBe(`other.${suffix}`);
    },
  );

  it("has no registrable domain for a host that is itself a public suffix", () => {
    expect(registrableDomainOf("eu.org")).toBeNull();
    expect(registrableDomainOf("co.id")).toBeNull();
    expect(registrableDomainOf("m.a.eu.org")).toBe("a.eu.org");
  });

  it.each(["uji.lovable.app", "uji.streamlit.app", "uji.herokuapp.com", "uji.eu.org"])(
    "says that %s is under a suffix a private body gives out",
    (host) => {
      expect(isUnderPrivateSuffix(host)).toBe(true);
    },
  );

  it.each(["uji.or.id", "uji.my.id", "uji.ac.id", "pidato.example.net"])(
    "says that %s is under no private suffix",
    (host) => {
      expect(isUnderPrivateSuffix(host)).toBe(false);
    },
  );

  it("reads the organization domain of an address under co.id", () => {
    const domain = extractEmailDomain("x@sub.acme.co.id");

    expect(domain).toBe("sub.acme.co.id");
    expect(organizationDomainOf(domain!)).toBe("acme.co.id");
  });
});
