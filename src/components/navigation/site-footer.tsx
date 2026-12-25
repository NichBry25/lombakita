import Link from "next/link";
import { LinkPendingSlot } from "@/components/ui";
import { COMPANY } from "@/config/company";
import type { AppLanguage } from "@/lib/language/app-languages";
import { addressInLanguage } from "@/lib/language/english-address";
import { wordsIn } from "@/lib/language/words";
import { FOOTER_WORDS } from "@/lib/language/words/footer-words";

/**
 * Browser versions the interface is built and verified against.
 *
 * Derived from the modern CSS this app ships UNGATED — not from a support policy, because the repo
 * has no browserslist config to read one from. Re-derive rather than guess if the stylesheet gains
 * a newer feature:
 *
 *   text-wrap: pretty   Chrome/Edge 117 · Safari 17.5 (balance) · Firefox 121 (balance)
 *   :has()              Firefox 121 is the late one; Chrome 105, Safari 15.4
 *   color-mix(in srgb)  Chrome/Edge 111 · Firefox 113 · Safari 16.2
 *
 * The numbers below are the LATEST of those per engine. The genuine floor is lower — only
 * `color-mix()` breaks anything if unsupported, since an invalid value drops the whole background
 * declaration; `:has()` and `text-wrap` degrade to plain wrapping and an unstyled featured card,
 * which is why the note tells older browsers they still work. `backdrop-filter` is deliberately
 * absent: it is @supports-guarded with an opaque fallback, so it constrains nothing.
 */
const VERIFIED_BROWSERS = [
  { name: "Chrome", minimumVersion: "117" },
  { name: "Edge", minimumVersion: "117" },
  { name: "Firefox", minimumVersion: "121" },
  { name: "Safari", minimumVersion: "17.5" },
] as const;

/**
 * The legal and identity routes every page has to reach, in the order the two-column grid reads:
 * down the first column, then down the second.
 *
 * Kept beside the footer that renders them because this is the only navigation to them in the
 * app: a reader looking for the terms they agreed to, or for how to reach support, looks at the
 * bottom of whatever page they are on.
 */
const LEGAL_LINKS = [
  { href: "/tentang", key: "about" },
  { href: "/panduan", key: "guide" },
  { href: "/kontak", key: "contact" },
  { href: "/syarat-ketentuan", key: "terms" },
  { href: "/kebijakan-privasi", key: "privacy" },
] as const;

const FOOTER_INFO_HEADING_ID = "footer-info-heading";

const VERSIONED_BROWSER_NAMES = VERIFIED_BROWSERS.map(
  (browser) => `${browser.name} ${browser.minimumVersion}+`,
);

export function SiteFooter({ language }: { language: AppLanguage }) {
  const words = wordsIn(FOOTER_WORDS, language);

  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <div className="stack-sm">
          <span className="footer-wordmark" aria-hidden="true" />
          <p className="footer-copy">{words.summary}</p>
        </div>
        <div className="footer-info">
          <h2 id={FOOTER_INFO_HEADING_ID}>{words.informationHeading}</h2>
          <nav aria-labelledby={FOOTER_INFO_HEADING_ID}>
            <ul className="footer-link-grid">
              {LEGAL_LINKS.map((link) => (
                <li key={link.href}>
                  <Link href={addressInLanguage(language, link.href)} className="footer-link">
                    {words.linkNames[link.key]}
                    <LinkPendingSlot />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </div>

      <div className="footer-legal">
        <div className="footer-legal-row">
          <a className="footer-link" href={`mailto:${COMPANY.supportEmail}`}>
            {COMPANY.supportEmail}
          </a>
        </div>
        <p className="footer-fine-print">{words.browserSupportNote(VERSIONED_BROWSER_NAMES)}</p>
      </div>
    </footer>
  );
}
