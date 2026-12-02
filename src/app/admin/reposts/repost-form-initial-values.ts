import type { RepostFormValues } from "@/components/reposts/repost-form-values";
import { formatWibDateStamp, WIB_TIME_ZONE } from "@/lib/dates/date-format";
import type { StaffRepostDetail } from "@/server/reposts/repost-staff-service";

const wibClockTimeOf = (instant: Date): string =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: WIB_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(instant);

const wibDateOrEmpty = (instant: Date | null): string =>
  instant === null ? "" : formatWibDateStamp(instant);

const textOrEmpty = (value: string | null): string => value ?? "";

const numberOrEmpty = (value: number | string | null): string =>
  value === null ? "" : String(Number(value));

/** What the repost form shows for a saved repost. */
export const toRepostFormValues = ({
  repost,
  topics,
  contacts,
  firstPlaceAmount,
}: StaffRepostDetail): RepostFormValues => {
  const endAt = repost.registrationEndAt;
  const endTime = endAt !== null && repost.registrationEndHasTime ? wibClockTimeOf(endAt) : "";

  return {
    title: repost.title,
    organizerDisplayName: textOrEmpty(repost.organizerDisplayName),
    organizerWebsiteUrl: textOrEmpty(repost.organizerWebsiteUrl),
    originalPostUrl: textOrEmpty(repost.originalPostUrl),
    sourcePlatform: textOrEmpty(repost.sourcePlatform),
    sourcePlatformOther: textOrEmpty(repost.sourcePlatformOther),
    sourceAccount: textOrEmpty(repost.sourceAccount),
    sourceTakenOn: textOrEmpty(repost.sourceTakenOn),
    registrationUrl: textOrEmpty(repost.registrationUrl),
    guidebookUrl: textOrEmpty(repost.guidebookUrl),
    registrationStartDate: wibDateOrEmpty(repost.registrationStartAt),
    registrationEndDate: wibDateOrEmpty(endAt),
    registrationEndTime: endTime,
    eventStartDate: wibDateOrEmpty(repost.eventStartAt),
    eventEndDate: wibDateOrEmpty(repost.eventEndAt),
    resultAnnouncementDate: wibDateOrEmpty(repost.resultAnnouncementAt),
    topics,
    audience: repost.audience ?? [],
    mode: textOrEmpty(repost.mode),
    minTeamSize: numberOrEmpty(repost.minTeamSize),
    maxTeamSize: numberOrEmpty(repost.maxTeamSize),
    location: textOrEmpty(repost.location),
    locationCity: textOrEmpty(repost.locationCity),
    feeState: textOrEmpty(repost.repostFeeState),
    feeAmount: numberOrEmpty(repost.repostFeeAmount),
    feeBasis: textOrEmpty(repost.repostFeeBasis),
    prizeTotalAmount: numberOrEmpty(repost.prizeTotalAmount),
    firstPlaceAmount: numberOrEmpty(firstPlaceAmount),
    posterR2Key: textOrEmpty(repost.posterR2Key),
    description: repost.description ?? "",
    contacts: contacts.map((contact) => ({
      name: contact.name,
      phone: textOrEmpty(contact.phone),
      roleLabel: textOrEmpty(contact.roleLabel),
    })),
  };
};
