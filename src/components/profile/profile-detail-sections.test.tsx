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

    expect(container.querySelector(".pf-timeline-item")).not.toBeNull();
    expect(container.querySelector(".pf-entry-sub")).toBeNull();
  });

  it("a certification with no issuer has no issuer line", () => {
    const { container } = renderSections({ certifications: [certification({})] });

    expect(container.querySelector(".pf-timeline-item")).not.toBeNull();
    expect(container.querySelector(".pf-entry-sub")).toBeNull();
  });
});
