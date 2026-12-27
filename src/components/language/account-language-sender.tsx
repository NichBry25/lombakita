"use client";

import { useSession } from "next-auth/react";
import { useEffect } from "react";
import { removeUnsentLanguage, sendUnsentLanguage } from "./account-language-note";

// Sends a language that the account may not hold yet, as soon as the page knows who is signed in.
export function AccountLanguageSender() {
  const { data: session, status: sessionStatus } = useSession();
  // The id and not the session, which is a new object now and then for the same person.
  const signedInUserId = session?.user.id;

  useEffect(() => {
    if (signedInUserId) void sendUnsentLanguage(signedInUserId);
  }, [signedInUserId]);

  useEffect(() => {
    if (sessionStatus === "unauthenticated") removeUnsentLanguage();
  }, [sessionStatus]);

  return null;
}
