export const SIGN_IN_CHOSEN_PARAM = "sendiri";

export const signInLinkOf = (returnPath: string): string =>
  `/auth/login?callbackUrl=${encodeURIComponent(returnPath)}&${SIGN_IN_CHOSEN_PARAM}=1`;
