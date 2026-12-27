import { repostApiFetch } from "@/components/reposts/repost-api-fetch";
import { jsonRequest, toRefusal } from "@/components/reposts/repost-form-refusal";
import type { RepostGuidebookFileValues } from "@/components/reposts/repost-form-values";
import { documentMimeTypeOf, type ReadingRoute } from "@/components/reposts/repost-reading-control";
import type { AppLanguage } from "@/lib/language/app-languages";
import { wordsIn } from "@/lib/language/words";
import { REPOST_FORM_WORDS } from "@/lib/language/words/repost-form-words";
import { sendFileToStorage } from "@/lib/media/send-file-to-storage";
import type { UploadProgress } from "@/lib/media/upload-progress";

type GuidebookUploadOutcome = { value: RepostGuidebookFileValues } | { refusal: string };

/** Sends one guidebook file to storage and attaches it to the repost of the route. */
export const uploadGuidebookFile = async (
  route: ReadingRoute,
  file: File,
  progress: UploadProgress,
  language: AppLanguage,
): Promise<GuidebookUploadOutcome> => {
  const { uploadFailed } = wordsIn(REPOST_FORM_WORDS, language).branches.guidebookFile;
  const repostPath = `${route.apiBasePath}/${route.competitionId}`;
  const refusedWith = async (response: Response): Promise<GuidebookUploadOutcome> => {
    const refusal = await toRefusal(response, uploadFailed, undefined, language);
    return { refusal: refusal.message };
  };

  const mimeType = documentMimeTypeOf(file);
  // The grant is signed with the declared size, so it must be the file's exact byte length.
  const grantResponse = await repostApiFetch(
    route.expectedUserId,
    `${repostPath}/guidebook-upload-url`,
    jsonRequest("POST", { mimeType, sizeBytes: file.size }),
  );
  if (!grantResponse.ok) return refusedWith(grantResponse);
  const grant = (await grantResponse.json()) as { uploadUrl: string; fileKey: string };

  const put = await sendFileToStorage({
    uploadUrl: grant.uploadUrl,
    contentType: mimeType,
    file,
    progress,
  });
  if (!put.ok) return { refusal: uploadFailed };

  const attachResponse = await repostApiFetch(
    route.expectedUserId,
    `${repostPath}/guidebook-files`,
    jsonRequest("POST", { fileKey: grant.fileKey, fileName: file.name }),
  );
  if (!attachResponse.ok) return refusedWith(attachResponse);
  const attached = (await attachResponse.json()) as {
    file: { id: string; fileName: string; uploadedAt: string };
  };
  const { id, fileName, uploadedAt } = attached.file;
  // The public route serves a file only once a saved cabang names it.
  return { value: { id, fileName, uploadedAt, openPath: null } };
};
