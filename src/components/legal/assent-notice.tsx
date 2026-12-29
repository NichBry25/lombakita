"use client";

import Link from "next/link";
import { useLanguage } from "@/components/language/language-context";
import { useWords } from "@/components/language/use-words";
import { addressInLanguage } from "@/lib/language/english-address";
import { ASSENT_WORDS } from "@/lib/language/words/assent-words";
import { FOOTER_WORDS } from "@/lib/language/words/footer-words";

/**
 * The line telling someone which terms bind them, shown where they commit to something.
 *
 * Static copy, deliberately. There is no checkbox, no state and no stored acceptance record: the
 * documents are linked at the point of action, and adding a tick box would imply a per-user
 * acceptance the product does not record.
 *
 * `withPaymentTerms` adds the refund position. It belongs only where money is about to move, and
 * it states the rule the product actually enforces: once a bukti transfer is filed, the candidate
 * has no self-service cancellation and no refund on their own initiative.
 */
export function AssentNotice({ withPaymentTerms = false }: { withPaymentTerms?: boolean }) {
  const language = useLanguage();
  const words = useWords(ASSENT_WORDS);
  const { linkNames } = useWords(FOOTER_WORDS);

  return (
    <div className="assent-notice stack-xs">
      <p>
        {words.beforeTermsLink}
        <Link href={addressInLanguage(language, "/syarat-ketentuan")}>{linkNames.terms}</Link>
        {words.betweenDocumentLinks}
        <Link href={addressInLanguage(language, "/kebijakan-privasi")}>{linkNames.privacy}</Link>.
      </p>
      {withPaymentTerms ? <p>{words.refundTerms}</p> : null}
    </div>
  );
}
