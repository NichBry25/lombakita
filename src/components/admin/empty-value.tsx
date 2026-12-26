import { useWords } from "@/components/language/use-words";
import { STAFF_FRAME_WORDS } from "@/lib/language/words/staff-frame-words";

/** Nilai kosong: a dash for the eye, words that say it is not filled in for a screen reader. */
export function EmptyValue() {
  const words = useWords(STAFF_FRAME_WORDS);
  return (
    <>
      <span aria-hidden="true">-</span>
      <span className="sr-only">{words.emptyValueName}</span>
    </>
  );
}
