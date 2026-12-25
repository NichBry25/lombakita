import { AuthPageSkeleton } from "@/components/ui";
import { loadingNamePairOf } from "@/lib/language/words/ui-words";

export default function MfaChallengeLoading() {
  return <AuthPageSkeleton label={loadingNamePairOf("twoStepChallenge")} fields={1} />;
}
