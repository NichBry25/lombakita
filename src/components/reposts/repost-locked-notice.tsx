import { ButtonLink, Feedback } from "@/components/ui";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";

export function RepostLockedNotice({
  message,
  listHref,
  language,
}: {
  message: string;
  listHref: string;
  language: AppLanguage;
}) {
  const { backToList } = wordsIn(REPOST_FORM_WORDS, language).page;
  return (
    <>
      <Feedback tone="warning">{message}</Feedback>
      <div>
        <ButtonLink href={listHref} variant="outline">
          {backToList}
        </ButtonLink>
      </div>
    </>
  );
}
