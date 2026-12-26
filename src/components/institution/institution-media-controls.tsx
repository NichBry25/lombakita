"use client";

import { Icon } from "@/components/ui";
import { useWords } from "@/components/language/use-words";
import { CroppedImageUpload } from "@/components/media/cropped-image-upload";
import { AVATAR_FRAME, BANNER_FRAME } from "@/lib/media/image-frames";
import { INSTITUTION_MEDIA_RULES } from "@/lib/media/institution-media-rules";
import { INSTITUTION_SETTINGS_WORDS } from "@/lib/language/words/institution-settings-words";

const basePath = (institutionSlug: string, kind: "logo" | "banner"): string =>
  `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/profile/${kind}`;

// The logo is framed as a square, like a profile photo: it renders at the same small sizes on the
// competition detail organizer block and shares the avatar's crop frame.
export function InstitutionLogoUpload({
  expectedUserId,
  institutionSlug,
  currentUrl,
}: {
  expectedUserId: string;
  institutionSlug: string;
  currentUrl: string | null;
}) {
  const words = useWords(INSTITUTION_SETTINGS_WORDS).logo;

  return (
    <div className="pf-media">
      <CroppedImageUpload
        expectedUserId={expectedUserId}
        currentUrl={currentUrl}
        copy={{
          frame: AVATAR_FRAME,
          shape: "blob",
          rules: INSTITUTION_MEDIA_RULES.logo,
          basePath: basePath(institutionSlug, "logo"),
          modalTitle: words.cropTitle,
          saveLabel: words.saveButton,
          uploadLabel: words.pickButton,
          removeLabel: words.removeName,
          uploadedMessage: words.uploaded,
          removedMessage: words.removed,
          hint: words.hint,
        }}
        preview={
          <span className="pf-media-avatar">
            {currentUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentUrl} alt="" />
            ) : (
              <Icon name="building" size="lg" aria-hidden="true" />
            )}
          </span>
        }
      />
    </div>
  );
}

export function InstitutionBannerUpload({
  expectedUserId,
  institutionSlug,
  currentUrl,
}: {
  expectedUserId: string;
  institutionSlug: string;
  currentUrl: string | null;
}) {
  const words = useWords(INSTITUTION_SETTINGS_WORDS).cover;

  return (
    <div className="pf-media pf-media-stacked">
      <CroppedImageUpload
        expectedUserId={expectedUserId}
        currentUrl={currentUrl}
        copy={{
          frame: BANNER_FRAME,
          shape: "rect",
          rules: INSTITUTION_MEDIA_RULES.banner,
          basePath: basePath(institutionSlug, "banner"),
          modalTitle: words.cropTitle,
          saveLabel: words.saveButton,
          uploadLabel: words.pickButton,
          removeLabel: words.removeName,
          uploadedMessage: words.uploaded,
          removedMessage: words.removed,
          hint: words.hint(BANNER_FRAME),
        }}
        preview={
          <span className="pf-media-banner">
            {currentUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={currentUrl} alt="" />
            ) : null}
          </span>
        }
      />
    </div>
  );
}
