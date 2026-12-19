export const SIGN_IN_PLACEHOLDER_FILLER = "Tersedia setelah masuk ke Lombakita";

// The filler is fixed text and takes no value, so nothing DEC-0348 hides reaches the page.
export function SignInPlaceholder() {
  return (
    <span className="sign-in-placeholder">
      <span className="sign-in-placeholder-filler" aria-hidden="true">
        {SIGN_IN_PLACEHOLDER_FILLER}
      </span>
    </span>
  );
}
