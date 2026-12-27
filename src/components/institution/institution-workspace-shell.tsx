"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Button,
  FormActionBar,
  FormError,
  FormHelp,
  FormInput,
  FormLabel,
  IconButton,
  PageHeader,
  SelectField,
  focusFirstInvalidField,
  usePageTransition,
} from "@/components/ui";
import { useToast } from "@/components/ui/primitives";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { addressInLanguage } from "@/lib/language/english-address";
import { INSTITUTION_FRAME_WORDS } from "@/lib/language/words/institution-frame-words";
import { ORGANIZER_PUBLIC_WORDS } from "@/lib/language/words/organizer-public-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
// Type-only: importing the enum value would pull the Drizzle schema into the client bundle.
import type { InstitutionType } from "@/server/db/schema";

const typeOptionsOf = (typeNames: Record<InstitutionType, string>) =>
  Object.entries(typeNames).map(([value, label]) => ({ value, label }));

const USERNAME_CLASH_CODE = "institution_slug_conflicts_with_username";

type CreatedInstitutionResponse = {
  institution: {
    slug: string;
  };
};

// returnPath is a same-site path the server page has already checked, or null for no return.
export const InstitutionWorkspaceShell = ({
  expectedUserId,
  returnPath,
}: {
  expectedUserId: string;
  returnPath: string | null;
}) => {
  const router = useRouter();
  const language = useLanguage();
  const words = useWords(INSTITUTION_FRAME_WORDS).create;
  const typeNames = useWords(ORGANIZER_PUBLIC_WORDS).institutionTypes;
  const [displayName, setDisplayName] = useState("");
  const [slug, setSlug] = useState("");
  const [institutionType, setInstitutionType] = useState<InstitutionType | "">("");
  const [hasTriedToSubmit, setHasTriedToSubmit] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const { addToast } = useToast();
  const { runAndNavigate } = usePageTransition();
  const showsKindError = hasTriedToSubmit && institutionType === "";
  const [showsUsernameClash, setShowsUsernameClash] = useState(false);
  // A refused submit moves focus to the field it marks, after the render that marks it.
  const formRef = useRef<HTMLFormElement>(null);
  const [errorFocusRequest, setErrorFocusRequest] = useState(0);
  useEffect(() => {
    if (errorFocusRequest === 0) return;
    focusFirstInvalidField(formRef.current);
  }, [errorFocusRequest]);

  // A new name or slug clears the username clash the last refusal marked on the name field.
  const changeDisplayName = (value: string) => {
    setDisplayName(value);
    setShowsUsernameClash(false);
  };

  const changeSlug = (value: string) => {
    setSlug(value);
    setShowsUsernameClash(false);
  };

  // No kind is preselected, so a host picks one on purpose: the kind is fixed at creation.
  const onSubmit = (event?: React.FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setHasTriedToSubmit(true);
    if (institutionType === "") {
      setErrorFocusRequest((request) => request + 1);
      return;
    }
    return runAndNavigate(() => createInstitution(institutionType), {
      message: words.creating,
    });
  };

  // Returns whether a navigation was started, so a rejected create drops the blocking screen
  // instead of leaving the user staring at it.
  const createInstitution = async (kind: InstitutionType): Promise<boolean> => {
    if (displayName.trim().length < 2) {
      addToast({ type: "error", message: words.nameTooShort });
      return false;
    }

    setIsCreating(true);

    const payload: {
      displayName: string;
      slug?: string;
      institutionType: InstitutionType;
    } = {
      displayName,
      institutionType: kind,
    };

    if (slug.trim().length > 0) {
      payload.slug = slug;
    }

    let response: Response;
    try {
      response = await sessionFetch(expectedUserId, "/api/v1/institutions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(payload),
      });
    } catch {
      addToast({ type: "error", message: words.notSent });
      setIsCreating(false);
      return false;
    }

    if (!response.ok) {
      const code = await readErrorCode(response);
      setIsCreating(false);
      // The address derives from the name unless a slug is typed, so the clash is shown on the name
      // field, next to what the host changes to fix it.
      if (code === USERNAME_CLASH_CODE) {
        setShowsUsernameClash(true);
        return false;
      }
      addToast({
        type: "error",
        message: errorMessageFor(code, words.refusals, words.failed, language),
      });
      return false;
    }

    const data = (await response.json()) as CreatedInstitutionResponse;
    addToast({ type: "success", message: words.created });
    setIsCreating(false);
    const nextAddress = returnPath ?? `/institution/${data.institution.slug}`;
    router.replace(addressInLanguage(language, nextAddress));
    return true;
  };

  return (
    <main className="page-shell app-page institution-form-page">
      <PageHeader title={words.title} description={words.description} />

      <section className="content-section">
        <form ref={formRef} className="stack-md" onSubmit={onSubmit}>
          <div className="form-field">
            <FormLabel htmlFor="institution-display-name" required>
              {words.nameLabel}
            </FormLabel>
            <FormInput
              id="institution-display-name"
              autoComplete="organization"
              value={displayName}
              onChange={(event) => changeDisplayName(event.target.value)}
              placeholder={words.namePlaceholder}
              required
              aria-invalid={showsUsernameClash}
              aria-describedby={showsUsernameClash ? "institution-display-name-error" : undefined}
            />
            {showsUsernameClash ? (
              <FormError id="institution-display-name-error">{words.usernameClash}</FormError>
            ) : null}
          </div>

          <div className="form-field">
            <FormLabel htmlFor="institution-type" required>
              {words.typeLabel}
            </FormLabel>
            <SelectField
              id="institution-type"
              label={words.typeLabel}
              required
              placeholder={words.typePlaceholder}
              value={institutionType}
              onChange={(value) => setInstitutionType(value as InstitutionType)}
              options={typeOptionsOf(typeNames)}
              aria-invalid={showsKindError}
              aria-describedby={showsKindError ? "institution-type-error" : undefined}
            />
            {showsKindError ? (
              <FormError id="institution-type-error">{words.typeMissing}</FormError>
            ) : null}
            <FormHelp>
              {words.typeHelp}{" "}
              <Link href={addressInLanguage(language, "/panduan#ruang-kerja")}>
                {words.typeHelpLinkName}
              </Link>
            </FormHelp>
          </div>

          <div className="form-field">
            <FormLabel htmlFor="institution-slug" optional>
              {words.slugLabel}
            </FormLabel>
            <FormInput
              id="institution-slug"
              value={slug}
              onChange={(event) => changeSlug(event.target.value)}
              placeholder="universitas-nusantara"
            />
          </div>
        </form>
      </section>

      <FormActionBar>
        <IconButton
          variant="plain"
          size="back"
          icon="arrow-left"
          label={words.backName}
          onClick={() => router.push("/recruiter-dashboard")}
        />
        <div className="form-action-bar-end">
          <Button type="button" onClick={() => onSubmit()} loading={isCreating}>
            {words.title}
          </Button>
        </div>
      </FormActionBar>
    </main>
  );
};
