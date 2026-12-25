"use client";

import { useWords } from "@/components/language/use-words";
import { FormLabel, PasswordField } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { PASSWORD_WORDS } from "@/lib/language/words/password-words";
import { SIGN_IN_WORDS } from "@/lib/language/words/sign-in-words";

const NEW_PASSWORD_MIN_LENGTH = 8;
const NEW_PASSWORD_MAX_LENGTH = 72;

/** The client-side mirror of the server's password rule; the server still decides. */
export const validateNewPassword = (
  password: string,
  confirmation: string,
  language: AppLanguage,
): string | null => {
  if (password !== confirmation) {
    return wordsIn(PASSWORD_WORDS, language).passwordsDiffer;
  }

  const length = password.trim().length;
  if (length < NEW_PASSWORD_MIN_LENGTH || length > NEW_PASSWORD_MAX_LENGTH) {
    return wordsIn(SIGN_IN_WORDS, language).passwordLength;
  }

  return null;
};

type NewPasswordFieldsProps = {
  idPrefix: string;
  password: string;
  confirmation: string;
  onPasswordChange: (value: string) => void;
  onConfirmationChange: (value: string) => void;
};

export function NewPasswordFields({
  idPrefix,
  password,
  confirmation,
  onPasswordChange,
  onConfirmationChange,
}: NewPasswordFieldsProps) {
  const words = useWords(PASSWORD_WORDS);

  return (
    <>
      <div className="form-field">
        <FormLabel htmlFor={`${idPrefix}-password`} required>
          {words.newPasswordLabel}
        </FormLabel>
        <PasswordField
          id={`${idPrefix}-password`}
          name="newPassword"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
        />
      </div>

      <div className="form-field">
        <FormLabel htmlFor={`${idPrefix}-confirmation`} required>
          {words.repeatNewPasswordLabel}
        </FormLabel>
        <PasswordField
          id={`${idPrefix}-confirmation`}
          name="confirmNewPassword"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={(event) => onConfirmationChange(event.target.value)}
        />
      </div>
    </>
  );
}
