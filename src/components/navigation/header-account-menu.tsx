"use client";

import Link from "next/link";
import { signOut } from "next-auth/react";
import { IconButton } from "@/components/ui";
import { useHeaderMenu } from "@/components/navigation/use-header-menu";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { HEADER_WORDS } from "@/lib/language/words/header-words";

const MENU_PANEL_ID = "header-account-menu-panel";
const ACCOUNT_ROW_COUNT = 4;
const CHANGE_PASSWORD_PATH = "/auth/change-password";
const CONNECTED_APPS_PATH = "/connected-apps";

type HeaderAccountMenuProps = {
  pathname: string;
};

// The one account control of a signed-in header. "Keluar" signs out at once and goes to the
// landing page, with no confirmation.
export function HeaderAccountMenu({ pathname }: HeaderAccountMenuProps) {
  const {
    open,
    setOpen,
    setActiveIndex,
    rootRef,
    menuRef,
    toggleMenu,
    onTriggerKeyDown,
    onMenuKeyDown,
  } = useHeaderMenu(ACCOUNT_ROW_COUNT);
  const language = useLanguage();
  const words = useWords(HEADER_WORDS);
  const isOnProfile = pathname.startsWith("/profile");
  const isOnChangePassword = pathname.startsWith(CHANGE_PASSWORD_PATH);
  const isOnConnectedApps = pathname.startsWith(CONNECTED_APPS_PATH);

  return (
    <div className="header-account-menu-root" ref={rootRef}>
      <IconButton
        icon="user"
        label={words.accountControlName}
        variant="plain"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={MENU_PANEL_ID}
        aria-current={isOnProfile ? "page" : undefined}
        onClick={toggleMenu}
        onKeyDown={onTriggerKeyDown}
      />
      {open ? (
        <div
          id={MENU_PANEL_ID}
          className="header-dashboard-panel header-account-panel"
          role="menu"
          aria-label={words.accountControlName}
          ref={menuRef}
          onKeyDown={onMenuKeyDown}
        >
          <Link
            href="/profile"
            role="menuitem"
            tabIndex={-1}
            className="header-dashboard-menuitem"
            aria-current={isOnProfile ? "page" : undefined}
            onClick={() => setOpen(false)}
            onFocus={() => setActiveIndex(0)}
          >
            {words.profileLink}
          </Link>
          <Link
            href={CHANGE_PASSWORD_PATH}
            role="menuitem"
            tabIndex={-1}
            className="header-dashboard-menuitem"
            aria-current={isOnChangePassword ? "page" : undefined}
            onClick={() => setOpen(false)}
            onFocus={() => setActiveIndex(1)}
          >
            {words.changePasswordLink}
          </Link>
          <Link
            href={CONNECTED_APPS_PATH}
            role="menuitem"
            tabIndex={-1}
            className="header-dashboard-menuitem"
            aria-current={isOnConnectedApps ? "page" : undefined}
            onClick={() => setOpen(false)}
            onFocus={() => setActiveIndex(2)}
          >
            {words.connectedAppsLink}
          </Link>
          <div className="header-menu-separator" role="separator" />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="header-dashboard-menuitem"
            onFocus={() => setActiveIndex(3)}
            onClick={() => void signOut({ callbackUrl: addressInLanguage(language, "/") })}
          >
            {words.signOutButton}
          </button>
        </div>
      ) : null}
    </div>
  );
}
