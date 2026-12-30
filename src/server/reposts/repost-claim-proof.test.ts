import { describe, expect, it } from "vitest";
import {
  isSharedPublicSuffix,
  organizationEmailMatch,
  organizationEmailPassesAtOnce,
  suffixLabelsOf,
} from "@/server/reposts/repost-claim-proof";

const CLAIMANT_ID = "claimant-1";
const POSTER_ID = "poster-1";

const passingInput = {
  channel: "staff_repost" as const,
  repostOrigin: null,
  websiteUrl: "https://himti.org",
  typedWebsiteUrl: "https://himti.org",
  claimantUserId: CLAIMANT_ID,
  createdByUserId: POSTER_ID,
  emailDomain: "himti.org",
};

// A website a person typed, so that the refusal under test is the only reason to wait.
const typedSite = (websiteUrl: string) => ({ websiteUrl, typedWebsiteUrl: websiteUrl });

describe("organizationEmailPassesAtOnce", () => {
  it("passes on the exact organiser domain", () => {
    expect(organizationEmailPassesAtOnce(passingInput)).toBe("himti.org");
  });

  it("pending for a website nobody typed", () => {
    const input = { ...passingInput, typedWebsiteUrl: null };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("pending when the typed address is on another host than the website", () => {
    const input = { ...passingInput, typedWebsiteUrl: "https://himpunan.org" };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("pending for a website on a shared host", () => {
    const input = { ...passingInput, ...typedSite("https://goers.co"), emailDomain: "goers.co" };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("pending for a subdomain site against a university email", () => {
    const input = {
      ...passingInput,
      ...typedSite("https://himti.cs.ui.ac.id"),
      emailDomain: "ui.ac.id",
    };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
    expect(organizationEmailMatch("ui.ac.id", "https://himti.cs.ui.ac.id")).toBe("ui.ac.id");
  });

  it("pending for a manual repost", () => {
    const input = { ...passingInput, channel: "manual_repost" as const };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("a repost the reader made never passes at once", () => {
    const input = { ...passingInput, repostOrigin: "instagram_worker" as const };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("the same input without the reader's origin passes", () => {
    const input = { ...passingInput, repostOrigin: null };

    expect(organizationEmailPassesAtOnce(input)).toBe("himti.org");
  });

  it("pending for the poster", () => {
    const input = { ...passingInput, claimantUserId: POSTER_ID };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("pending for a website with a path", () => {
    const input = { ...passingInput, ...typedSite("https://himti.org/acara") };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("pending for a shared suffix", () => {
    const sharedSuffixSites = ["himti.edu.sg", "himti.desa.id", "himti.or.id"];

    for (const host of sharedSuffixSites) {
      const input = { ...passingInput, ...typedSite(`https://${host}`), emailDomain: host };
      expect(organizationEmailPassesAtOnce(input)).toBeNull();
    }
  });

  it("pending when the repost names no website", () => {
    const input = { ...passingInput, websiteUrl: null };

    expect(organizationEmailPassesAtOnce(input)).toBeNull();
  });

  it("passes for a website written with www and a single slash", () => {
    const input = { ...passingInput, ...typedSite("https://www.himti.org/") };

    expect(organizationEmailPassesAtOnce(input)).toBe("himti.org");
  });
});

describe("the public suffix of a domain", () => {
  it("reads the labels after the registrable name", () => {
    expect(suffixLabelsOf("himti.cs.ui.ac.id")).toEqual(["ac", "id"]);
    expect(suffixLabelsOf("himti.org")).toEqual(["org"]);
  });

  it("reads no labels from a domain that is itself a suffix", () => {
    expect(suffixLabelsOf("ac.id")).toEqual([]);
  });

  it("marks the academic, government and or.id suffixes as shared and an ordinary one as not", () => {
    expect(isSharedPublicSuffix("ui.ac.id")).toBe(true);
    expect(isSharedPublicSuffix("himti.go.id")).toBe(true);
    expect(isSharedPublicSuffix("himti.or.id")).toBe(true);
    expect(isSharedPublicSuffix("himti.org")).toBe(false);
    expect(isSharedPublicSuffix("himti.co.id")).toBe(false);
  });
});
