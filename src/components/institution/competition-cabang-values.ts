// What the hosted cabang editor holds while it is edited, and how it becomes the body of the
// categories route. A cabang keeps its stored id, and a new one has none until it is saved.

import { toCategoryValues } from "@/components/reposts/repost-form-initial-values";
import {
  amountOrNull,
  dateAndTimeOrNull,
  emptyCategory,
  textOrNull,
  toCategoryRequest,
  type RepostCategoryValues,
} from "@/components/reposts/repost-form-values";
import type { HostedCategoryResponse } from "@/server/competitions/hosted-cabang-service";

export type HostedGroupLinkValues = { url: string; description: string };

export type HostedCabangValues = RepostCategoryValues & {
  id: string | null;
  minimumParticipantEntries: string;
  groupLinks: HostedGroupLinkValues[];
  resultAnnouncementDate: string;
  resultAnnouncementTime: string;
};

export const fromHostedCategoryResponse = (
  response: HostedCategoryResponse,
): HostedCabangValues => ({
  ...toCategoryValues({
    ...response,
    feeBasis: null,
    prizeTotalAmount: null,
    prizeFirstAmount: null,
  }),
  id: response.id,
  minimumParticipantEntries:
    response.minimumParticipantEntries === null ? "" : String(response.minimumParticipantEntries),
  groupLinks: response.groupLinks.map((link) => ({
    url: link.url,
    description: link.description ?? "",
  })),
  resultAnnouncementDate: response.resultAnnouncement?.date ?? "",
  resultAnnouncementTime: response.resultAnnouncement?.time ?? "",
});

export const emptyHostedCabang = (): HostedCabangValues => ({
  ...emptyCategory(),
  id: null,
  minimumParticipantEntries: "",
  groupLinks: [],
  resultAnnouncementDate: "",
  resultAnnouncementTime: "",
});

export const toHostedCategoriesRequestBody = (
  values: readonly HostedCabangValues[],
): { categories: unknown[] } => ({
  categories: values.map((value) => ({
    ...toCategoryRequest(value),
    id: value.id,
    minimumParticipantEntries: amountOrNull(value.minimumParticipantEntries),
    groupLinks: value.groupLinks.map((link) => ({
      url: textOrNull(link.url),
      description: textOrNull(link.description),
    })),
    resultAnnouncement: dateAndTimeOrNull(
      value.resultAnnouncementDate,
      value.resultAnnouncementTime,
    ),
  })),
});
