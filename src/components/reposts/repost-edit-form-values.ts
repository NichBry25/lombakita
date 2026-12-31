// What the repost form shows for a saved repost. It reads server code, so only a server page and a
// test import it, never a client component.

import { withEventDatesAsStage } from "@/components/reposts/repost-event-dates";
import {
  textOrEmpty,
  toContactValues,
  toRepostCabangValues,
  withOnlyCabangFollowingTitle,
} from "@/components/reposts/repost-form-initial-values";
import {
  newGuidebookKey,
  newStageKey,
  type RepostFormValues,
  type RepostGuidebookFileValues,
} from "@/components/reposts/repost-form-values";
import { viewRepostCabang } from "@/server/reposts/repost-cabang-view";
import { isWebsiteHostTyped } from "@/server/reposts/repost-claim-proof";
import type { RepostEditDetail } from "@/server/reposts/repost-write-steps";

// A named file with no row is an error, because the next save would delete a file read as absent.
const guidebookFileValuesOf = (
  { repost, guidebookFiles }: RepostEditDetail,
  fileId: string | null,
): RepostGuidebookFileValues | null => {
  if (fileId === null) return null;
  const file = guidebookFiles.find((entry) => entry.id === fileId);
  if (!file) {
    throw new Error(`The guidebook list names a file the repost does not have: ${fileId}`);
  }

  const isPublic = repost.status === "published" && repost.takenDownAt === null;
  return {
    id: file.id,
    fileName: file.fileName,
    uploadedAt: file.uploadedAt.toISOString(),
    openPath: isPublic ? `/api/v1/competitions/${repost.id}/guidebook/${file.id}` : null,
  };
};

export const toRepostFormValues = (detail: RepostEditDetail): RepostFormValues => {
  const { repost, categories, contacts } = detail;
  const cabang = viewRepostCabang(repost, categories).map(toRepostCabangValues);
  const guidebooks = detail.guidebooks.map(({ name, url, fileId }) => ({
    key: newGuidebookKey(),
    name,
    url: url ?? "",
    file: guidebookFileValuesOf(detail, fileId),
  }));
  const storedStages = detail.stages.map(({ title, startDate, endDate }) => ({
    key: newStageKey(),
    title,
    startDate,
    endDate: endDate ?? "",
  }));
  const moved = withEventDatesAsStage(
    withOnlyCabangFollowingTitle(cabang, repost.title),
    storedStages,
  );
  const organizerWebsiteUrl = textOrEmpty(repost.organizerWebsiteUrl);

  return {
    title: repost.title,
    organizerDisplayName: textOrEmpty(repost.organizerDisplayName),
    organizerWebsiteUrl,
    organizerWebsiteTyped: isWebsiteHostTyped(organizerWebsiteUrl, repost.organizerWebsiteTypedUrl),
    originalPostUrl: textOrEmpty(repost.originalPostUrl),
    sourcePlatform: textOrEmpty(repost.sourcePlatform),
    sourcePlatformOther: textOrEmpty(repost.sourcePlatformOther),
    sourceAccount: textOrEmpty(repost.sourceAccount),
    sourceTakenOn: textOrEmpty(repost.sourceTakenOn),
    contacts: contacts.map(toContactValues),
    categories: moved.categories,
    stages: moved.stages,
    guidebooks,
  };
};
