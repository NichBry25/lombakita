// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { ProfileHero } from "./profile-hero";

describe("the top of a profile", () => {
  it.each([
    ["id", "Kandidat Terverifikasi", "Unduh", "Edit profil"],
    ["en", "Verified Candidate", "Download", "Edit profile"],
  ] as const)(
    "in %s shows the badge, the resume link and the edit link",
    (language, badgeText, resumeText, editLinkName) => {
      render(
        <ProfileHero
          language={language}
          displayName="John Doe"
          username="john_abc1"
          bio={null}
          avatarUrl={null}
          bannerUrl={null}
          affiliation={null}
          location={null}
          websiteUrl={null}
          candidateVerified
          trustedRecruiter={false}
          resumeDownloadUrl="https://files.example/cv.pdf"
          editHref="/profile/edit"
        />,
      );

      expect(screen.getByText(badgeText)).toBeTruthy();
      expect(screen.getByText(resumeText)).toBeTruthy();
      expect(screen.getByRole("link", { name: editLinkName })).toBeTruthy();
    },
  );
});
