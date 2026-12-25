// @vitest-environment node

import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { RegistrationButton } from "./registration-button";

const base = {
  registrationPath: "/competitions/seed-academy/seed-open/registration",
  signInPath: "/auth/login?callbackUrl=%2Fcompetitions%2Fseed-academy%2Fseed-open&sendiri=1",
  candidateRoleOfferPath: null,
  isCancelled: false,
  language: "id" as const,
};

// The words a reader sees on the control, without its markup.
const visibleTextOf = (html: string): string => html.replace(/<[^>]+>/g, "").trim();

const HOST_OFFER_PATH =
  "/auth/verify-role?as=candidate&callbackUrl=%2Fcompetitions%2Fseed-academy%2Fseed-open";

describe("RegistrationButton", () => {
  it("sends a signed-out visitor to sign in from an open competition", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton {...base} ctaState="open" isSignedIn={false} isCandidate={false} />,
    );

    expect(html).toContain(
      'href="/auth/login?callbackUrl=%2Fcompetitions%2Fseed-academy%2Fseed-open&amp;sendiri=1"',
    );
    expect(visibleTextOf(html)).toBe("Daftar");
    expect(html).not.toContain("disabled");
  });

  it("draws the arrow of Daftar at the small icon size", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton {...base} ctaState="open" isSignedIn={true} isCandidate={true} />,
    );

    expect(html).toContain('data-size="sm"');
    expect(html).not.toContain('class="ui-icon" data-size="md"');
  });

  it("keeps the button disabled for a signed-in account that is not a candidate", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton {...base} ctaState="open" isSignedIn={true} isCandidate={false} />,
    );

    expect(html).toContain("disabled");
    expect(visibleTextOf(html)).toBe("Daftar");
    expect(html).not.toContain("href");
  });

  it("links a candidate to the registration page", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton {...base} ctaState="open" isSignedIn={true} isCandidate={true} />,
    );

    expect(html).toContain('href="/competitions/seed-academy/seed-open/registration"');
  });

  it("keeps a not-yet-open competition disabled when signed out", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton
        {...base}
        ctaState="not_yet_open"
        isSignedIn={false}
        isCandidate={false}
      />,
    );

    expect(html).toContain("disabled");
    expect(html).toContain("Belum dibuka");
  });

  it("sends a signed-in host to add the participant role and come back", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton
        {...base}
        ctaState="open"
        isSignedIn={true}
        isCandidate={false}
        candidateRoleOfferPath={HOST_OFFER_PATH}
      />,
    );

    expect(html).toContain(
      'href="/auth/verify-role?as=candidate&amp;callbackUrl=%2Fcompetitions%2Fseed-academy%2Fseed-open"',
    );
    expect(visibleTextOf(html)).toBe("Daftar");
    expect(html).not.toContain("disabled");
  });

  it("keeps a closed competition disabled for a host", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton
        {...base}
        ctaState="closed"
        isSignedIn={true}
        isCandidate={false}
        candidateRoleOfferPath={HOST_OFFER_PATH}
      />,
    );

    expect(html).toContain("disabled");
    expect(html).toContain('aria-label="Pendaftaran ditutup"');
    expect(visibleTextOf(html)).toBe("Ditutup");
    expect(html).not.toContain("href");
  });

  it("says registration is closed only for the review on a frozen competition", () => {
    const html = renderToStaticMarkup(
      <RegistrationButton
        {...base}
        ctaState="closed"
        isSignedIn={false}
        isCandidate={false}
        isUnderReview
      />,
    );

    expect(html).toContain('aria-label="Pendaftaran ditutup sementara"');
    expect(visibleTextOf(html)).toBe("Ditutup sementara");
  });
});

describe("the register button in English", () => {
  const textInEnglish = (
    state: Pick<Parameters<typeof RegistrationButton>[0], "ctaState"> &
      Partial<Parameters<typeof RegistrationButton>[0]>,
  ): string => {
    const html = renderToStaticMarkup(
      <RegistrationButton
        {...base}
        isSignedIn={false}
        isCandidate={false}
        {...state}
        language="en"
      />,
    );
    return visibleTextOf(html);
  };

  it("names each state", () => {
    expect(textInEnglish({ ctaState: "open" })).toBe("Register");
    expect(textInEnglish({ ctaState: "not_yet_open" })).toBe("Not open yet");
    expect(textInEnglish({ ctaState: "closed", isUnderReview: true })).toBe("Closed for now");
    expect(textInEnglish({ ctaState: "open", isCancelled: true })).toBe("Competition canceled");
  });
});
