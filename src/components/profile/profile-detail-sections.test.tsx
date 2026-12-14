// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import {
  emptyProfileCollections,
  type CertificationEntry,
  type ExperienceEntry,
} from "@/server/user-profile/profile-collections-core";
import { ProfileDetailSections } from "./profile-detail-sections";

const experience = (overrides: Partial<ExperienceEntry>): ExperienceEntry => ({
  id: "exp-1",
  title: "Barista",
  organizationName: null,
  location: null,
  startDate: null,
  endDate: null,
  isCurrent: false,
  description: null,
  ...overrides,
});

const certification = (overrides: Partial<CertificationEntry>): CertificationEntry => ({
  id: "cert-1",
  name: "Kursus Dasar",
  issuer: null,
  issueDate: null,
  expiryDate: null,
  credentialId: null,
  credentialUrl: null,
  fileName: null,
  fileUrl: null,
  ...overrides,
});

const renderSections = (collections: Partial<ReturnType<typeof emptyProfileCollections>>) =>
  render(
    <ProfileDetailSections
      variant="public"
      collections={{ ...emptyProfileCollections(), ...collections }}
    />,
  );

describe("the public profile sections", () => {
  it("an experience with no organisation shows the location alone", () => {
    const { container, rerender } = renderSections({
      experiences: [experience({ location: "Jakarta" })],
    });

    expect(container.querySelector(".pf-entry-sub")?.textContent).toBe("Jakarta");

    rerender(
      <ProfileDetailSections
        variant="public"
        collections={{ ...emptyProfileCollections(), experiences: [experience({})] }}
      />,
    );

    expect(container.querySelector(".profile-entry")).not.toBeNull();
    expect(container.querySelector(".pf-entry-sub")).toBeNull();
  });

  it("a certification with no issuer has no issuer line", () => {
    const { container } = renderSections({ certifications: [certification({})] });

    expect(container.querySelector(".profile-entry")).not.toBeNull();
    expect(container.querySelector(".pf-entry-sub")).toBeNull();
  });
});

describe("the skills of a profile", () => {
  const skill = (index: number) => ({
    id: `skill-${index}`,
    name: `Keahlian ${index}`,
    position: index,
    links:
      index === 1
        ? [
            { id: "exp-1", kind: "experience" as const, title: "Barista" },
            { id: "cert-1", kind: "certification" as const, title: "Kursus Dasar" },
          ]
        : [],
  });

  it("shows the first three in order with their links and folds the rest under Tampilkan semua", () => {
    const { container } = renderSections({ skills: [1, 2, 3, 4, 5].map(skill) });

    const [shownList, foldedList] = Array.from(container.querySelectorAll(".pf-skill-rows"));
    const names = (list: Element | undefined) =>
      Array.from(list?.querySelectorAll(".pf-entry-title") ?? []).map((node) => node.textContent);
    expect(names(shownList)).toEqual(["Keahlian 1", "Keahlian 2", "Keahlian 3"]);
    expect(names(foldedList)).toEqual(["Keahlian 4", "Keahlian 5"]);
    expect(container.querySelector(".pf-skill-more > summary")?.textContent).toBe(
      "Tampilkan semua (5)",
    );
    expect(
      Array.from(shownList?.querySelectorAll(".pf-skill-link") ?? []).map((n) => n.textContent),
    ).toEqual(["Barista", "Kursus Dasar"]);
  });

  it("has no fold with three skills or fewer", () => {
    const { container } = renderSections({ skills: [1, 2, 3].map(skill) });

    expect(container.querySelector(".pf-skill-more")).toBeNull();
  });
});
