"use client";

import Link from "next/link";
import { signOut } from "next-auth/react";
import type { RefObject } from "react";
import { ButtonLink } from "@/components/ui";
import {
  HEADER_DASHBOARD_ROWS,
  isOnDashboardRow,
  resolveDashboardRowTarget,
  type HeaderProfiles,
} from "@/components/navigation/header-dashboards";
import { LanguageSwitch } from "@/components/language/language-switch";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { HEADER_WORDS } from "@/lib/language/words/header-words";

type SignedInKind = "participant" | "platform_ops" | "finance_ops" | "other_operational";

type HeaderPhoneSheetProps = {
  isOpen: boolean;
  sheetRef: RefObject<HTMLElement | null>;
  pathname: string;
  closeSheet: (options: { returnFocus: boolean }) => void;
  isOnCompetitions: boolean;
  signedIn: SignedInKind | null;
  showsSignInButton: boolean;
  signInHref: string;
  profiles: HeaderProfiles;
  showsLanguageSwitch: boolean;
};

// The phone navigation: a sheet that hangs from the bar over a scrim, in groups of where to go,
// the dashboards and the account. The scrim is a plain element because the sheet closes on any tap
// outside it, and Escape and the toggle are handled by the caller's hook.
export function HeaderPhoneSheet({
  isOpen,
  sheetRef,
  pathname,
  closeSheet,
  isOnCompetitions,
  signedIn,
  showsSignInButton,
  signInHref,
  profiles,
  showsLanguageSwitch,
}: HeaderPhoneSheetProps) {
  const language = useLanguage();
  const words = useWords(HEADER_WORDS);
  const dataOpen = isOpen ? "true" : "false";
  const closeAfterLink = () => closeSheet({ returnFocus: true });

  return (
    <>
      <div
        className="header-sheet-scrim"
        data-open={dataOpen}
        aria-hidden="true"
        onClick={closeAfterLink}
      />
      <nav
        id="mobile-navigation"
        ref={sheetRef}
        className="header-sheet"
        data-open={dataOpen}
        aria-label={words.phoneNavigationName}
      >
        <div className="header-sheet-group">
          <Link
            href={addressInLanguage(language, "/competitions")}
            className="header-sheet-row"
            aria-current={isOnCompetitions ? "page" : undefined}
            onClick={closeAfterLink}
          >
            {words.exploreLink}
          </Link>
        </div>
        {signedIn === null && showsSignInButton ? (
          <div className="header-sheet-group">
            <ButtonLink
              href={signInHref}
              variant="outline"
              size="md"
              fullWidth
              className="header-sheet-sign-in"
              onClick={closeAfterLink}
            >
              {words.signInLink}
            </ButtonLink>
          </div>
        ) : null}
        {signedIn === "participant" ? (
          <div className="header-sheet-group">
            {HEADER_DASHBOARD_ROWS.map((row) => {
              const target = resolveDashboardRowTarget(row, profiles);
              const isCurrent = !target.needsActivation && isOnDashboardRow(pathname, row);
              return (
                <Link
                  key={row.key}
                  href={target.href}
                  className="header-sheet-row"
                  aria-current={isCurrent ? "page" : undefined}
                  onClick={closeAfterLink}
                >
                  {words.dashboardRows[row.key].sheetLabel}
                  {target.needsActivation ? (
                    <span className="header-menu-status">{words.activateMark}</span>
                  ) : null}
                </Link>
              );
            })}
          </div>
        ) : null}
        {signedIn === "platform_ops" ? (
          <div className="header-sheet-group">
            <Link
              href="/admin"
              className="header-sheet-row"
              aria-current={pathname.startsWith("/admin") ? "page" : undefined}
              onClick={closeAfterLink}
            >
              Platform Operations
            </Link>
          </div>
        ) : null}
        {signedIn === "finance_ops" ? (
          <div className="header-sheet-group">
            <Link
              href="/finance"
              className="header-sheet-row"
              aria-current={pathname.startsWith("/finance") ? "page" : undefined}
              onClick={closeAfterLink}
            >
              Finance Operations
            </Link>
          </div>
        ) : null}
        {signedIn !== null ? (
          <div className="header-sheet-group">
            <Link
              href="/profile"
              className="header-sheet-row"
              aria-current={pathname.startsWith("/profile") ? "page" : undefined}
              onClick={closeAfterLink}
            >
              {words.profileLink}
            </Link>
            <Link
              href="/auth/change-password"
              className="header-sheet-row"
              aria-current={pathname.startsWith("/auth/change-password") ? "page" : undefined}
              onClick={closeAfterLink}
            >
              {words.changePasswordLink}
            </Link>
            <Link
              href="/connected-apps"
              className="header-sheet-row"
              aria-current={pathname.startsWith("/connected-apps") ? "page" : undefined}
              onClick={closeAfterLink}
            >
              {words.connectedAppsLink}
            </Link>
            <button
              type="button"
              className="header-sheet-row"
              onClick={() => {
                closeSheet({ returnFocus: false });
                void signOut({ callbackUrl: addressInLanguage(language, "/") });
              }}
            >
              {words.signOutButton}
            </button>
          </div>
        ) : null}
        {showsLanguageSwitch ? (
          <div className="header-sheet-group">
            <LanguageSwitch />
          </div>
        ) : null}
      </nav>
    </>
  );
}
