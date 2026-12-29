"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  Button,
  ButtonLink,
  Feedback,
  FormInput,
  FormLabel,
  FormLabelText,
  FormTextarea,
  Icon,
  Skeleton,
  UploadProgressBar,
} from "@/components/ui";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { useToast } from "@/components/ui/primitives";
import { errorMessageFor } from "@/lib/errors/error-copy";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import { useUploadProgress } from "@/lib/media/upload-progress";
import { addressInLanguage } from "@/lib/language/english-address";
import { PAYMENT_DETAILS_WORDS } from "@/lib/language/words/payment-details-words";
import { readErrorCode, sessionFetch } from "@/lib/session/session-fetch";
import { QRIS_MAX_BYTES, qrisMimeTypeForFileName } from "@/lib/finance/qris-file";
import { formatFileSize } from "@/lib/text/format-file-size";
import { hasUnsavedFields } from "@/lib/ui/unsaved-fields";

type Instructions = {
  bankName: string | null;
  accountNumber: string | null;
  accountHolderName: string | null;
  qrisR2Key: string | null;
  instructionsNote: string | null;
};

const EMPTY: Instructions = {
  bankName: "",
  accountNumber: "",
  accountHolderName: "",
  qrisR2Key: null,
  instructionsNote: "",
};

/**
 * Where this institution wants to be paid.
 *
 * A sub-form with its own endpoint and no Save of its own: the settings page's one Simpan in the bar
 * calls `save` through `handleRef` when this section has unsaved changes.
 *
 * The one thing this surface has to communicate, and the reason its copy leads with it: the money
 * never touches Lombakita. These are the institution's own account details, republished verbatim to
 * every payer, and a digit wrong here sends real transfers to an account nobody is watching. The
 * platform cannot detect that, because it never sees the money, so the accuracy of this form is the
 * check there is.
 */
/** What the settings page's bar asks of this section. */
export type PaymentInstructionsHandle = {
  hasUnsavedChanges: () => boolean;
  // "saved" when the server took the details, "stopped" when it refused or the connection failed.
  save: () => Promise<"saved" | "stopped">;
};

const fieldsOf = (instructions: Instructions): Record<string, string> => ({
  bankName: instructions.bankName ?? "",
  accountNumber: instructions.accountNumber ?? "",
  accountHolderName: instructions.accountHolderName ?? "",
  qrisR2Key: instructions.qrisR2Key ?? "",
  instructionsNote: instructions.instructionsNote ?? "",
});

export function PaymentInstructionsSection({
  institutionSlug,
  expectedUserId,
  handleRef,
  onUnsavedChange,
}: {
  institutionSlug: string;
  expectedUserId: string;
  handleRef: Ref<PaymentInstructionsHandle>;
  onUnsavedChange: (hasUnsavedChanges: boolean) => void;
}) {
  const { addToast } = useToast();
  const words = useWords(PAYMENT_DETAILS_WORDS);
  const language = useLanguage();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState<Instructions>(EMPTY);
  // What the server last held, so the bar knows whether this section has anything to save.
  const [savedForm, setSavedForm] = useState<Instructions>(EMPTY);
  const hasUnsavedChanges = hasUnsavedFields(fieldsOf(form), fieldsOf(savedForm));
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const uploadProgress = useUploadProgress();
  const [isOpeningQris, setIsOpeningQris] = useState(false);
  // The link opens the QRIS the server holds, so it is offered only while the form shows that one.
  const showsSavedQris = savedForm.qrisR2Key !== null && form.qrisR2Key === savedForm.qrisR2Key;

  const base = `/api/v1/institutions/${encodeURIComponent(institutionSlug)}/payment-instructions`;

  const load = useCallback(async () => {
    try {
      const response = await fetch(base, { credentials: "include" });
      if (!response.ok) return;

      const { instructions } = (await response.json()) as { instructions: Instructions | null };
      // An institution with no row yet is a normal state, not an error: it simply has not said
      // where to send money, which is exactly what this form is for.
      if (instructions) {
        const loaded = {
          bankName: instructions.bankName ?? "",
          accountNumber: instructions.accountNumber ?? "",
          accountHolderName: instructions.accountHolderName ?? "",
          qrisR2Key: instructions.qrisR2Key,
          instructionsNote: instructions.instructionsNote ?? "",
        };
        setForm(loaded);
        setSavedForm(loaded);
      }
    } finally {
      setIsLoading(false);
    }
  }, [base]);

  useEffect(() => {
    void load();
  }, [load]);

  const update = (field: keyof Instructions) => (value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const openSavedQris = async () => {
    setIsOpeningQris(true);
    try {
      const response = await fetch(`${base}/qris-view-url`, { credentials: "include" });

      if (!response.ok) {
        const code = await readErrorCode(response);
        addToast({
          type: "error",
          message: errorMessageFor(code, words.refusals, words.fallbacks.view, language),
        });
        return;
      }

      const { url } = (await response.json()) as { url: string };
      window.open(url, "_blank", "noopener,noreferrer");
    } catch {
      addToast({ type: "error", message: words.qrisNotOpened });
    } finally {
      setIsOpeningQris(false);
    }
  };

  const qrisTooLargeMessage = (sizeBytes: number): string =>
    words.qrisTooLarge(formatFileSize(sizeBytes), formatFileSize(QRIS_MAX_BYTES));

  const uploadQris = async (file: File) => {
    // These checks are repeated on the server. They run here as well so the organiser is told before
    // a file leaves their machine, rather than after an upload that was always going to be refused.
    if (qrisMimeTypeForFileName(file.name) === null) {
      addToast({
        type: "error",
        message: words.refusals.payment_instructions_qris_format_unsupported,
      });
      return;
    }
    if (file.size === 0) {
      addToast({ type: "error", message: words.qrisEmpty });
      return;
    }
    if (file.size > QRIS_MAX_BYTES) {
      addToast({ type: "error", message: qrisTooLargeMessage(file.size) });
      return;
    }

    setIsUploading(true);
    uploadProgress.begin([file]);
    try {
      const grantResponse = await sessionFetch(expectedUserId, `${base}/qris-upload-url`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ fileName: file.name, sizeBytes: file.size }),
      });

      if (!grantResponse.ok) {
        const code = await readErrorCode(grantResponse);
        const grantRefusals = {
          ...words.refusals,
          payment_instructions_qris_too_large: qrisTooLargeMessage(file.size),
        };
        addToast({
          type: "error",
          message: errorMessageFor(code, grantRefusals, words.fallbacks.grant, language),
        });
        return;
      }

      const grant = (await grantResponse.json()) as {
        uploadUrl: string;
        r2Key: string;
        contentType: string;
      };

      const put = await sendFileToStorage({
        uploadUrl: grant.uploadUrl,
        contentType: grant.contentType,
        file,
        progress: uploadProgress,
      });

      if (!put.ok) {
        addToast({ type: "error", message: words.qrisNotStored });
        return;
      }

      // Held in form state, not saved yet. The key becomes this institution's published QRIS only
      // when the organiser saves, so an upload they change their mind about is simply never used.
      setForm((prev) => ({ ...prev, qrisR2Key: grant.r2Key }));
      addToast({ type: "success", message: words.qrisUploaded });
    } catch {
      addToast({ type: "error", message: words.qrisNotUploaded });
    } finally {
      uploadProgress.end();
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const save = async (): Promise<"saved" | "stopped"> => {
    if (isSaving) return "stopped";
    setIsSaving(true);

    try {
      const response = await sessionFetch(expectedUserId, base, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(form),
      });

      if (!response.ok) {
        const code = await readErrorCode(response);
        addToast({
          type: "error",
          message: errorMessageFor(code, words.refusals, words.fallbacks.save, language),
        });
        return "stopped";
      }

      setSavedForm(form);
      addToast({ type: "success", message: words.saved });
      return "saved";
    } catch {
      addToast({ type: "error", message: words.notSaved });
      return "stopped";
    } finally {
      setIsSaving(false);
    }
  };

  useImperativeHandle(handleRef, () => ({ hasUnsavedChanges: () => hasUnsavedChanges, save }));

  useEffect(() => {
    onUnsavedChange(hasUnsavedChanges);
  }, [hasUnsavedChanges, onUnsavedChange]);

  if (isLoading) {
    return (
      <section className="content-section">
        <div className="stack-md" aria-label={words.loadingName}>
          <Skeleton variant="title" />
          <Skeleton variant="media" />
        </div>
      </section>
    );
  }

  // The server refuses missing bank details only when no QRIS is on file.
  const bankDetailsRequired = form.qrisR2Key === null;

  return (
    <section className="content-section">
      <div className="section-heading">
        <div>
          <h2>{words.heading}</h2>
        </div>
      </div>

      <Feedback tone="warning" lead={words.checkNumberLead}>
        {words.moneyGoesStraight}
        <div>
          <ButtonLink
            variant="link"
            size="sm"
            href={addressInLanguage(language, "/syarat-ketentuan#biaya-pendaftaran")}
          >
            {words.paymentRulesLink}
          </ButtonLink>
        </div>
      </Feedback>

      <p className="muted-copy">{words.fillOneOfBoth}</p>

      <form
        className="stack-md"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="form-field">
          <FormLabel
            htmlFor="pi-bank-name"
            required={bankDetailsRequired}
            optional={!bankDetailsRequired}
          >
            {words.bankNameLabel}
          </FormLabel>
          <FormInput
            id="pi-bank-name"
            value={form.bankName ?? ""}
            maxLength={120}
            placeholder="Bank Mandiri"
            onChange={(event) => update("bankName")(event.target.value)}
          />
        </div>

        <div className="form-field">
          <FormLabel
            htmlFor="pi-account-number"
            required={bankDetailsRequired}
            optional={!bankDetailsRequired}
          >
            {words.accountNumberLabel}
          </FormLabel>
          <FormInput
            id="pi-account-number"
            // `inputMode` rather than `type="number"`: an account number is a digit STRING, and a
            // numeric input drops leading zeros and offers a spinner that can silently change it.
            inputMode="numeric"
            value={form.accountNumber ?? ""}
            maxLength={40}
            placeholder="1370012345678"
            onChange={(event) => update("accountNumber")(event.target.value)}
          />
          <p className="form-help">{words.accountNumberHelp}</p>
        </div>

        <div className="form-field">
          <FormLabel
            htmlFor="pi-account-holder"
            required={bankDetailsRequired}
            optional={!bankDetailsRequired}
          >
            {words.accountHolderLabel}
          </FormLabel>
          <FormInput
            id="pi-account-holder"
            value={form.accountHolderName ?? ""}
            maxLength={160}
            placeholder="Yayasan Seed Academy"
            onChange={(event) => update("accountHolderName")(event.target.value)}
          />
          <p className="form-help">{words.accountHolderHelp}</p>
        </div>

        {/* The same upload row every other file field in the app uses: a button that opens the
            picker, the current selection beside it, and the native input kept out of sight. A bare
            `<input type="file">` wearing `.form-input` renders the browser's own control, which is
            the one thing no other control on this page does. */}
        <div className="form-field">
          <FormLabelText id="pi-qris-label" optional>
            QRIS
          </FormLabelText>
          <div className="pf-media-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={isUploading}
              onClick={() => fileInputRef.current?.click()}
              leadingIcon={<Icon name="upload" size="sm" aria-hidden="true" />}
            >
              {words.chooseQrisFile}
            </Button>
            <span className="form-help">{form.qrisR2Key ? words.qrisOnFile : words.noQrisYet}</span>
            {showsSavedQris ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                leadingIcon={<Icon name="eye" size="sm" aria-hidden="true" />}
                loading={isOpeningQris}
                aria-label={words.viewQrisName}
                onClick={() => void openSavedQris()}
              >
                {words.viewQris}
              </Button>
            ) : null}
          </div>
          <UploadProgressBar progress={uploadProgress} />
          <input
            ref={fileInputRef}
            id="pi-qris"
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-labelledby="pi-qris-label"
            disabled={isUploading}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadQris(file);
            }}
          />
          <p className="form-help">{words.qrisHelp(formatFileSize(QRIS_MAX_BYTES))}</p>
        </div>

        <div className="form-field">
          <FormLabel htmlFor="pi-note" optional>
            {words.noteLabel}
          </FormLabel>
          <FormTextarea
            id="pi-note"
            rows={3}
            value={form.instructionsNote ?? ""}
            maxLength={500}
            placeholder={words.notePlaceholder}
            onChange={(event) => update("instructionsNote")(event.target.value)}
          />
        </div>
      </form>
    </section>
  );
}
