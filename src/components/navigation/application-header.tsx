"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { isSelfServiceRole, sessionHasRole } from "@/lib/access/roles";
import { signInLinkOf } from "@/lib/auth/signInLinkOf";
import { sameSitePathOr } from "@/lib/session/return-path";
import { NotificationBell } from "@/app/notification-bell";
import { IconButton, IconButtonLink, LinkPendingSlot } from "@/components/ui";
import { HeaderDashboardMenu } from "@/components/navigation/header-dashboard-menu";
import { HeaderIdentity } from "@/components/navigation/header-identity";
import { HeaderPhoneSheet } from "@/components/navigation/header-phone-sheet";
import { PHONE_SHEET_TOGGLE_ID, usePhoneSheet } from "@/components/navigation/use-phone-sheet";
import { LanguageSwitch } from "@/components/language/language-switch";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage, toPlainAddress } from "@/lib/language/english-address";
import { HEADER_WORDS } from "@/lib/language/words/header-words";

const HEADER_SCROLL_THRESHOLD_PX = 8;

type ThemeName = "light" | "dark";

function isOnCompetitionPages(pathname: string) {
  return toPlainAddress(pathname).startsWith("/competitions");
}

function resolveInitialTheme(): ThemeName {
  const savedTheme = window.localStorage.getItem("lombakita-theme");
  if (savedTheme === "light" || savedTheme === "dark") return savedTheme;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function ApplicationHeader({
  showsLanguageSwitch = false,
}: {
  showsLanguageSwitch?: boolean;
}) {
  const pathname = usePathname();
  const returnPath = sameSitePathOr(pathname, "");
  const keepsReturnPath = returnPath !== "" && !returnPath.startsWith("/auth/");
  const onSignInForm = returnPath === "/auth/login" || returnPath === "/auth/register";
  const signInHref = keepsReturnPath ? signInLinkOf(returnPath) : "/auth/login";
  const { data: session, status } = useSession();
  const [theme, setTheme] = useState<ThemeName>("light");
  const [scrolled, setScrolled] = useState(false);
  const phoneSheet = usePhoneSheet(pathname);
  const language = useLanguage();
  const words = useWords(HEADER_WORDS);

  useEffect(() => {
    const frameId = window.requestAnimationFrame(() => {
      const initialTheme = resolveInitialTheme();
      document.documentElement.dataset.theme = initialTheme;
      setTheme(initialTheme);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, []);

  useEffect(() => {
    const updateScrolledState = () => {
      setScrolled(window.scrollY > HEADER_SCROLL_THRESHOLD_PX);
    };

    updateScrolledState();
    window.addEventListener("scroll", updateScrolledState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrolledState);
  }, []);

  // An operational account cannot act on any participant surface, so the participant entry points
  // are withheld rather than shown and then refused. Its own workspace is offered instead. Signed-
  // out visitors keep every participant entry point — those lead to sign-in, which is the point.
  const isSessionLoading = status === "loading";
  const isAuthenticated = status === "authenticated";
  const role = session?.user?.role;
  const isOperationalAccount = isAuthenticated && !isSelfServiceRole(role);
  const showsParticipantNavigation = isAuthenticated && !isOperationalAccount;
  // The inbox route refuses a session that has not passed its code, so the bell stays away until then.
  const mfaStatus = session?.user?.mfaStatus;
  const hasPassedCodeStep =
    mfaStatus !== "enrolment_required" && mfaStatus !== "challenge_required";
  const showsNotificationBell = isAuthenticated && hasPassedCodeStep;
  const showsPlatformOpsNavigation = role === "platform_ops";
  const showsFinanceOpsNavigation = role === "finance_ops";
  const verifiedRoles = session?.user?.verifiedRoles;
  const profiles = {
    candidate: sessionHasRole(role, verifiedRoles, "candidate"),
    recruiter: sessionHasRole(role, verifiedRoles, "recruiter"),
  };
  const isCompetitionsCurrent = isOnCompetitionPages(pathname);

  function resolveSignedInKind() {
    if (!isAuthenticated) return null;
    if (showsParticipantNavigation) return "participant";
    if (showsPlatformOpsNavigation) return "platform_ops";
    if (showsFinanceOpsNavigation) return "finance_ops";
    return "other_operational";
  }

  function toggleTheme() {
    const nextTheme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = nextTheme;
    window.localStorage.setItem("lombakita-theme", nextTheme);
    setTheme(nextTheme);
  }

  return (
    <header className="site-header" data-scrolled={scrolled ? "true" : "false"}>
      <div className="header-inner">
        {/* The landing page is the slowest indexable route to first byte and has no `loading.tsx`
            — an indexable route cannot have one — so the wordmark acknowledges its own click here.
            While the navigation is in flight the spinner takes the wordmark's place. */}
        <Link
          href={addressInLanguage(language, "/")}
          className="brand-lockup"
          aria-label={words.homeLinkName}
        >
          <span className="brand-wordmark-slot">
            <LinkPendingSlot
              leadingIcon={
                <>
                  <span className="brand-wordmark brand-wordmark-primary" aria-hidden="true" />
                  <span className="brand-wordmark brand-wordmark-reversed" aria-hidden="true" />
                </>
              }
            />
          </span>
        </Link>

        <nav className="desktop-nav" aria-label={words.mainNavigationName}>
          <Link
            href={addressInLanguage(language, "/competitions")}
            className="header-nav-link"
            aria-current={isCompetitionsCurrent ? "page" : undefined}
          >
            <span className="header-nav-label" data-label={words.exploreLink}>
              {words.exploreLink}
            </span>
          </Link>
          {showsParticipantNavigation ? (
            <HeaderDashboardMenu pathname={pathname} profiles={profiles} />
          ) : null}
          {showsPlatformOpsNavigation ? (
            <Link
              href="/admin"
              className="header-nav-link"
              aria-current={pathname.startsWith("/admin") ? "page" : undefined}
            >
              <span className="header-nav-label" data-label="Platform Operations">
                Platform Operations
              </span>
            </Link>
          ) : null}
          {showsFinanceOpsNavigation ? (
            <Link
              href="/finance"
              className="header-nav-link"
              aria-current={pathname.startsWith("/finance") ? "page" : undefined}
            >
              <span className="header-nav-label" data-label="Finance Operations">
                Finance Operations
              </span>
            </Link>
          ) : null}
        </nav>

        <div className="header-actions">
          {isSessionLoading ? (
            <span className="header-icon-reserve" aria-hidden="true" />
          ) : (
            <>
              {isOperationalAccount ? null : (
                <IconButtonLink
                  href="/saved"
                  icon="bookmark"
                  label={words.savedCompetitionsLink}
                  variant="plain"
                />
              )}
              {showsNotificationBell ? (
                <NotificationBell isCurrentPage={pathname.startsWith("/inbox")} />
              ) : null}
            </>
          )}
          {showsLanguageSwitch ? <LanguageSwitch /> : null}
          <IconButton
            icon="moon"
            label={words.themeButtonName}
            tooltip={theme === "dark" ? words.darkThemeOffTooltip : words.darkThemeOnTooltip}
            variant="plain"
            className="theme-toggle"
            aria-pressed={theme === "dark"}
            onClick={toggleTheme}
          />
          <HeaderIdentity
            sessionStatus={status}
            pathname={pathname}
            signInHref={signInHref}
            onSignInForm={onSignInForm}
          />
          <IconButton
            id={PHONE_SHEET_TOGGLE_ID}
            icon={phoneSheet.isOpen ? "close" : "menu"}
            label={phoneSheet.isOpen ? words.closeMenuButton : words.openMenuButton}
            variant="plain"
            className="mobile-nav-toggle"
            aria-expanded={phoneSheet.isOpen}
            aria-controls="mobile-navigation"
            onClick={phoneSheet.toggleSheet}
          />
        </div>
      </div>

      <HeaderPhoneSheet
        isOpen={phoneSheet.isOpen}
        sheetRef={phoneSheet.sheetRef}
        pathname={pathname}
        closeSheet={phoneSheet.closeSheet}
        isOnCompetitions={isCompetitionsCurrent}
        signedIn={resolveSignedInKind()}
        showsSignInButton={status !== "loading" && !onSignInForm}
        signInHref={signInHref}
        profiles={profiles}
        showsLanguageSwitch={showsLanguageSwitch}
      />
    </header>
  );
}
