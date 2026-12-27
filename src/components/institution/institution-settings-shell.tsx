"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarNote,
  Button,
  FormActionBar,
  FormHelp,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  HeaderPictureTile,
  Icon,
  IconButton,
  Skeleton,
  TileHeader,
  usePageTransition,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { useModal, useToast, type ModalOutcome } from "@/components/ui/primitives";
import {
  InstitutionBannerUpload,
  InstitutionLogoUpload,
} from "@/components/institution/institution-media-controls";
import {
  PaymentInstructionsSection,
  type PaymentInstructionsHandle,
} from "@/components/institution/payment-instructions-section";
import { formatDisplayToken } from "@/lib/text/capitalize";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { addressInLanguage } from "@/lib/language/english-address";
import { INSTITUTION_SETTINGS_WORDS } from "@/lib/language/words/institution-settings-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";
import type { InstitutionType } from "@/server/db/schema";
import type { TickPath } from "@/server/institution-verification/tick-transition";

type SocialPlatform = "linkedin" | "github" | "instagram" | "x" | "website";

const SOCIAL_PLATFORMS: Array<{ platform: SocialPlatform; label: string; placeholder: string }> = [
  { platform: "website", label: "Website", placeholder: "https://institusi.ac.id" },
  { platform: "linkedin", label: "LinkedIn", placeholder: "https://linkedin.com/company/…" },
  { platform: "instagram", label: "Instagram", placeholder: "https://instagram.com/…" },
  { platform: "x", label: "X (Twitter)", placeholder: "https://x.com/…" },
  { platform: "github", label: "GitHub", placeholder: "https://github.com/…" },
];

type InstitutionSettingsResponse = {
  institution: {
    institutionId: string;
    displayName: string;
    slug: string;
    description: string | null;
    status: "active" | "inactive" | "suspended";
    institutionType: string | null;
    ownerMembership: {
      membershipId: string;
      membershipRole: "institution_owner" | "institution_staff" | "institution_member";
      membershipStatus: "invited" | "active" | "inactive" | "revoked";
      joinedAt: string;
    };
    createdAt: string;
    updatedAt: string;
  };
};

type ProfileResponse = {
  profile: {
    about: string | null;
    contactName: string | null;
    contactEmail: string | null;
    contactPhone: string | null;
    websiteUrl: string | null;
    logoUrl: string | null;
    bannerUrl: string | null;
    socialLinks: Array<{ platform: SocialPlatform; url: string }>;
  };
};

const emptySocials = (): Record<SocialPlatform, string> => ({
  linkedin: "",
  github: "",
  instagram: "",
  x: "",
  website: "",
});

const TICK_REMOVAL_UNCONFIRMED_CODE = "institution_tick_removal_unconfirmed";

export const InstitutionSettingsShell = ({
  institutionSlug,
  expectedUserId,
  tickPath,
  institutionName,
  logoUrl: headerLogoUrl,
}: {
  institutionSlug: string;
  expectedUserId: string;
  tickPath: TickPath | null;
  institutionName: string;
  logoUrl: string | null;
}) => {
  const router = useRouter();
  const { begin: beginPageTransition } = usePageTransition();
  const { addToast } = useToast();
  const { openModal } = useModal();
  const language = useLanguage();
  const words = useWords(INSTITUTION_SETTINGS_WORDS);
  // The two reads run once for each institution and take their sentences from this ref, so that a
  // change of the page's language does not read again over what the owner has typed.
  const wordsRef = useRef(words);
  const languageRef = useRef(language);
  useEffect(() => {
    wordsRef.current = words;
    languageRef.current = language;
  }, [words, language]);
  const [activeSlug, setActiveSlug] = useState(institutionSlug);

  // Identity — the page's primary form, saved from the sticky action bar.
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [institutionType, setInstitutionType] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  // What the server last returned for the identity form, the profile form and the payment details.
  // The bar's one Simpan saves each section that differs from it.
  const [savedIdentity, setSavedIdentity] = useState({ displayName: "", slug: "" });
  const identityHasUnsavedChanges = hasUnsavedFields({ displayName, slug }, savedIdentity);

  // Public organizer profile — an independent sub-form with its own Save.
  const [about, setAbout] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [socials, setSocials] = useState<Record<SocialPlatform, string>>(emptySocials());
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [bannerUrl, setBannerUrl] = useState<string | null>(null);
  const [isProfileLoading, setIsProfileLoading] = useState(true);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  // The organizer profile section renders once the profile read succeeds.
  const [hasProfile, setHasProfile] = useState(false);
  const [savedProfile, setSavedProfile] = useState<Record<string, string>>({});
  const profileFields = { about, contactName, contactEmail, contactPhone, ...socials };
  const profileHasUnsavedChanges = hasProfile && hasUnsavedFields(profileFields, savedProfile);
  const paymentRef = useRef<PaymentInstructionsHandle>(null);
  const [paymentHasUnsavedChanges, setPaymentHasUnsavedChanges] = useState(false);
  const [isSavingAll, setIsSavingAll] = useState(false);
  const hasUnsavedChanges =
    identityHasUnsavedChanges || profileHasUnsavedChanges || paymentHasUnsavedChanges;

  const applyInstitution = useCallback((data: InstitutionSettingsResponse) => {
    setDisplayName(data.institution.displayName);
    setSlug(data.institution.slug);
    setSavedIdentity({
      displayName: data.institution.displayName,
      slug: data.institution.slug,
    });
    setInstitutionType(data.institution.institutionType);
  }, []);

  const loadInstitution = useCallback(async () => {
    setIsLoading(true);

    const response = await fetch(
      `/api/v1/institutions/${encodeURIComponent(activeSlug)}/settings`,
      {
        cache: "no-store",
        credentials: "include",
      },
    );

    if (!response.ok) {
      const code = await readErrorCode(response);
      const { refusals, fallbacks } = wordsRef.current;
      addToast({
        type: "error",
        message: errorMessageFor(code, refusals.load, fallbacks.load, languageRef.current),
      });
      setIsLoading(false);
      return;
    }

    applyInstitution((await response.json()) as InstitutionSettingsResponse);
    setIsLoading(false);
  }, [activeSlug, addToast, applyInstitution]);

  const loadProfile = useCallback(async () => {
    setIsProfileLoading(true);
    try {
      const response = await fetch(
        `/api/v1/institutions/${encodeURIComponent(activeSlug)}/profile`,
        { cache: "no-store", credentials: "include" },
      );
      if (!response.ok) {
        addToast({ type: "error", message: wordsRef.current.profileNotLoaded });
        return;
      }
      const { profile } = (await response.json()) as ProfileResponse;
      setAbout(profile.about ?? "");
      setContactName(profile.contactName ?? "");
      setContactEmail(profile.contactEmail ?? "");
      setContactPhone(profile.contactPhone ?? "");
      const nextSocials = emptySocials();
      for (const link of profile.socialLinks) {
        nextSocials[link.platform] = link.url;
      }
      setSocials(nextSocials);
      setSavedProfile({
        about: profile.about ?? "",
        contactName: profile.contactName ?? "",
        contactEmail: profile.contactEmail ?? "",
        contactPhone: profile.contactPhone ?? "",
        ...nextSocials,
      });
      setLogoUrl(profile.logoUrl);
      setBannerUrl(profile.bannerUrl);
      setHasProfile(true);
    } catch {
      addToast({ type: "error", message: wordsRef.current.profileNotLoaded });
    } finally {
      setIsProfileLoading(false);
    }
  }, [activeSlug, addToast]);

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      void loadInstitution();
      void loadProfile();
    }, 0);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [loadInstitution, loadProfile]);

  const openTickRemovalWarning = (warning: {
    body: string;
    confirmLabel: string;
    confirmChange: () => Promise<ModalOutcome>;
  }) => {
    openModal({
      title: words.tickRemoval.title,
      body: warning.body,
      alert: true,
      actions: [
        { label: words.tickRemoval.keepButton },
        { label: warning.confirmLabel, variant: "primary", onClick: warning.confirmChange },
      ],
    });
  };

  // `description` is deliberately not sent: the organizer profile's `about` replaced it as the
  // authored blurb, and omitting the key preserves whatever is stored.
  const sendIdentityPatch = (options: { acknowledgeTickRemoval: boolean }) =>
    sessionFetch(
      expectedUserId,
      `/api/v1/institutions/${encodeURIComponent(activeSlug)}/settings`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          options.acknowledgeTickRemoval
            ? { displayName, slug, acknowledgeTickRemoval: true }
            : { displayName, slug },
        ),
      },
    );

  const finishIdentitySave = async (response: Response) => {
    const data = (await response.json()) as InstitutionSettingsResponse;
    const nextSlug = data.institution.slug;

    applyInstitution(data);
    addToast({ type: "success", message: words.saved });
    setIsSaving(false);

    // A renamed institution moves to a new URL. Only that branch is a page change, so the
    // blocking screen is raised here rather than at submit time.
    if (nextSlug !== activeSlug) {
      setActiveSlug(nextSlug);
      beginPageTransition(words.movingToNewAddress);
      router.replace(`/institution/${nextSlug}/settings`);
    }
  };

  const confirmIdentityChange = async (): Promise<ModalOutcome> => {
    let response: Response;
    try {
      response = await sendIdentityPatch({ acknowledgeTickRemoval: true });
    } catch {
      return { ok: false, message: words.requestNotSent };
    }

    if (!response.ok) {
      const code = await readErrorCode(response);
      return {
        ok: false,
        message: errorMessageFor(code, words.refusals.identity, words.fallbacks.identity, language),
      };
    }

    await finishIdentitySave(response);
    return { ok: true };
  };

  const saveIdentity = async (): Promise<"saved" | "stopped"> => {
    if (displayName.trim().length < 2) {
      addToast({ type: "error", message: words.nameTooShort });
      return "stopped";
    }

    if (slug.trim().length < 3) {
      addToast({ type: "error", message: words.slugTooShort });
      return "stopped";
    }

    setIsSaving(true);

    const response = await sendIdentityPatch({ acknowledgeTickRemoval: false });

    if (!response.ok) {
      const code = await readErrorCode(response);
      setIsSaving(false);
      if (code === TICK_REMOVAL_UNCONFIRMED_CODE) {
        openTickRemovalWarning({
          body: words.tickRemoval.renameBody,
          confirmLabel: words.tickRemoval.renameButton,
          confirmChange: confirmIdentityChange,
        });
        return "stopped";
      }
      addToast({
        type: "error",
        message: errorMessageFor(code, words.refusals.identity, words.fallbacks.identity, language),
      });
      return "stopped";
    }

    await finishIdentitySave(response);
    return "saved";
  };

  const sendProfilePatch = (options: { acknowledgeTickRemoval: boolean }) => {
    const socialLinks = SOCIAL_PLATFORMS.map(({ platform }) => ({
      platform,
      url: socials[platform].trim(),
    })).filter((link) => link.url.length > 0);
    const body = {
      about,
      contactName,
      contactEmail,
      contactPhone,
      websiteUrl: socials.website,
      socialLinks,
    };

    return sessionFetch(
      expectedUserId,
      `/api/v1/institutions/${encodeURIComponent(activeSlug)}/profile`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          options.acknowledgeTickRemoval ? { ...body, acknowledgeTickRemoval: true } : body,
        ),
      },
    );
  };

  const confirmProfileChange = async (): Promise<ModalOutcome> => {
    let response: Response;
    try {
      response = await sendProfilePatch({ acknowledgeTickRemoval: true });
    } catch {
      return { ok: false, message: words.requestNotSent };
    }

    if (!response.ok) {
      const code = await readErrorCode(response);
      return {
        ok: false,
        message: errorMessageFor(code, words.refusals.profile, words.fallbacks.profile, language),
      };
    }

    setSavedProfile(profileFields);
    addToast({ type: "success", message: words.profileSaved });
    return { ok: true };
  };

  const saveProfile = async (): Promise<"saved" | "stopped"> => {
    if (isSavingProfile) return "stopped";
    setIsSavingProfile(true);

    try {
      const response = await sendProfilePatch({ acknowledgeTickRemoval: false });

      if (!response.ok) {
        const code = await readErrorCode(response);
        if (code === TICK_REMOVAL_UNCONFIRMED_CODE) {
          openTickRemovalWarning({
            body: words.tickRemoval.websiteBody,
            confirmLabel: words.tickRemoval.websiteButton,
            confirmChange: confirmProfileChange,
          });
          return "stopped";
        }
        addToast({
          type: "error",
          message: errorMessageFor(code, words.refusals.profile, words.fallbacks.profile, language),
        });
        return "stopped";
      }

      setSavedProfile(profileFields);
      addToast({ type: "success", message: words.profileSaved });
      return "saved";
    } catch {
      addToast({ type: "error", message: words.profileNotSavedOffline });
      return "stopped";
    } finally {
      setIsSavingProfile(false);
    }
  };

  // The bar's one Simpan saves each section that has unsaved changes, and stops at the first that
  // is refused or asks for a confirmation, whose own message says which it was. The identity goes
  // last: a new slug moves the page to a new address, which the other two sections' requests must
  // not run after. With nothing changed it saves the identity, as it always did.
  const saveAll = async () => {
    if (isSavingAll) return;
    const steps: Array<() => Promise<"saved" | "stopped">> = [];
    if (profileHasUnsavedChanges) steps.push(saveProfile);
    if (paymentRef.current?.hasUnsavedChanges()) steps.push(() => paymentRef.current!.save());
    if (identityHasUnsavedChanges || steps.length === 0) steps.push(saveIdentity);
    setIsSavingAll(true);
    try {
      for (const step of steps) {
        if ((await step()) !== "saved") return;
      }
    } finally {
      setIsSavingAll(false);
    }
  };

  return (
    <main className="page-shell app-page institution-form-page">
      <TileHeader
        tile={<HeaderPictureTile pictureUrl={headerLogoUrl} motifSeedText={institutionName} />}
        title={words.title}
        mark={
          institutionType ? (
            <span className="status-badge">
              {words.institutionTypes[institutionType as InstitutionType] ??
                formatDisplayToken(institutionType)}
            </span>
          ) : null
        }
      />

      <section className="content-section">
        <div className="section-heading">
          <div>
            <h2>{words.identityHeading}</h2>
          </div>
        </div>
        {isLoading ? (
          <div className="stack-md" aria-label={words.identityLoadingName}>
            <Skeleton variant="title" />
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        ) : (
          <form
            className="stack-md"
            onSubmit={(event) => {
              event.preventDefault();
              void saveAll();
            }}
          >
            <div className="form-field">
              <FormLabel htmlFor="institution-settings-display-name" required>
                {words.nameLabel}
              </FormLabel>
              <FormInput
                id="institution-settings-display-name"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="institution-settings-slug" required>
                {words.slugLabel}
              </FormLabel>
              <FormInput
                id="institution-settings-slug"
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                required
              />
              {tickPath === "instagram" && slug !== savedIdentity.slug ? (
                <FormHelp>{words.socialBioNote}</FormHelp>
              ) : null}
            </div>
          </form>
        )}
      </section>

      {isProfileLoading ? (
        <section className="content-section">
          <div className="stack-md" aria-label={words.profileLoadingName}>
            <Skeleton variant="title" />
            <Skeleton variant="media" />
            <Skeleton variant="media" />
          </div>
        </section>
      ) : hasProfile ? (
        <section className="content-section">
          <div className="section-heading">
            <div>
              <h2>{words.profileHeading}</h2>
            </div>
          </div>
          <p className="muted-copy">{words.profileShownWhere}</p>

          <form
            className="stack-md"
            onSubmit={(event) => {
              event.preventDefault();
              void saveAll();
            }}
          >
            <div className="form-field">
              <FormLabelText optional>{words.logoLabel}</FormLabelText>
              <InstitutionLogoUpload
                expectedUserId={expectedUserId}
                institutionSlug={activeSlug}
                currentUrl={logoUrl}
              />
            </div>

            <div className="form-field">
              <FormLabelText optional>{words.coverLabel}</FormLabelText>
              <InstitutionBannerUpload
                expectedUserId={expectedUserId}
                institutionSlug={activeSlug}
                currentUrl={bannerUrl}
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="institution-profile-about" optional>
                {words.aboutLabel}
              </FormLabel>
              <FormTextarea
                id="institution-profile-about"
                rows={5}
                value={about}
                maxLength={2000}
                onChange={(event) => setAbout(event.target.value)}
              />
              <p className="form-help">{words.aboutHelp}</p>
            </div>

            <div className="form-field">
              <FormLabel htmlFor="institution-profile-contact-name" optional>
                {words.contactNameLabel}
              </FormLabel>
              <FormInput
                id="institution-profile-contact-name"
                value={contactName}
                maxLength={160}
                onChange={(event) => setContactName(event.target.value)}
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="institution-profile-contact-email" optional>
                {words.contactEmailLabel}
              </FormLabel>
              <FormInput
                id="institution-profile-contact-email"
                type="email"
                value={contactEmail}
                maxLength={254}
                onChange={(event) => setContactEmail(event.target.value)}
              />
            </div>

            <div className="form-field">
              <FormLabel htmlFor="institution-profile-contact-phone" optional>
                {words.contactPhoneLabel}
              </FormLabel>
              <FormInput
                id="institution-profile-contact-phone"
                value={contactPhone}
                maxLength={40}
                onChange={(event) => setContactPhone(event.target.value)}
              />
            </div>

            <fieldset className="form-field">
              {SOCIAL_PLATFORMS.map(({ platform, label, placeholder }) => (
                <div className="form-field" key={platform}>
                  <FormLabel htmlFor={`institution-profile-social-${platform}`} optional>
                    {label}
                  </FormLabel>
                  <FormInput
                    id={`institution-profile-social-${platform}`}
                    type="url"
                    value={socials[platform]}
                    placeholder={placeholder}
                    maxLength={2048}
                    onChange={(event) =>
                      setSocials((prev) => ({ ...prev, [platform]: event.target.value }))
                    }
                  />
                </div>
              ))}
              <p className="form-help">{words.emptyLinkHelp}</p>
            </fieldset>
          </form>
        </section>
      ) : null}

      {/* Its own endpoint, saved by the bar's Simpan like the sections above. Rendered after the
          profile section because it is administrative rather than public-facing. */}
      {!isLoading ? (
        <PaymentInstructionsSection
          institutionSlug={activeSlug}
          expectedUserId={expectedUserId}
          handleRef={paymentRef}
          onUnsavedChange={setPaymentHasUnsavedChanges}
        />
      ) : null}

      <FormActionBar>
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label={words.backName}
          onClick={() => router.push(addressInLanguage(language, `/institution/${activeSlug}`))}
        />
        {!isLoading ? (
          <div className="form-action-bar-end">
            {hasUnsavedChanges ? <BarNote>{words.unsavedNote}</BarNote> : null}
            <Button
              type="button"
              onClick={() => void saveAll()}
              loading={isSavingAll || isSaving}
              leadingIcon={<Icon name="save" />}
            >
              {words.saveButton}
            </Button>
          </div>
        ) : null}
      </FormActionBar>
    </main>
  );
};
