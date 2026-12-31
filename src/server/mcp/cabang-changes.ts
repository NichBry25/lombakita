import type { StoredHostedCategory } from "@/server/competitions/hosted-cabang-store";

type SentDate = { date: string; time?: string };

/** One cabang as a call sends it: without a cabangId it is a new one. */
export type CabangChange = {
  cabangId?: string;
  title?: string;
  registrationEnd?: SentDate;
  submissionDeadline?: SentDate | null;
  audience?: StoredHostedCategory["audience"];
  mode?: NonNullable<StoredHostedCategory["mode"]>;
  minTeamSize?: number;
  maxTeamSize?: number;
  topics?: StoredHostedCategory["topics"];
  description?: string | null;
  minimumParticipantEntries?: number | null;
  resultAnnouncement?: SentDate;
};

type CabangField = Exclude<keyof CabangChange, "cabangId">;

type ComparedCabang = Pick<StoredHostedCategory, "id" | CabangField>;

const sentValuesOf = (change: CabangChange): Omit<CabangChange, "cabangId"> => {
  const values = { ...change };
  delete values.cabangId;
  return values;
};

const isNewCabang = (change: CabangChange): boolean => change.cabangId === undefined;

// A request without a groupLinks key keeps the links a cabang has.
const toRequestKeepingLinks = (cabang: StoredHostedCategory): Record<string, unknown> => {
  const request: Record<string, unknown> = { ...cabang };
  delete request.groupLinks;
  return request;
};

/**
 * The whole cabang list to save: the stored cabang with the sent fields laid over them, then the new
 * ones, which state no price.
 */
export const layChangesOverCabang = (
  stored: readonly StoredHostedCategory[],
  changes: readonly CabangChange[],
): Record<string, unknown>[] => {
  const kept = stored.map((cabang) => {
    const change = changes.find((sent) => sent.cabangId === cabang.id);
    const sentValues = change ? sentValuesOf(change) : {};
    return { ...toRequestKeepingLinks(cabang), ...sentValues };
  });
  const added = changes
    .filter(isNewCabang)
    .map((change) => ({ ...sentValuesOf(change), id: null, feeState: null, feeWaves: [] }));
  return [...kept, ...added];
};

const fieldsSentIn = (change: CabangChange): CabangField[] =>
  Object.keys(sentValuesOf(change)) as CabangField[];

/**
 * The sent fields whose stored value differs after the save, named by their place in the sent list.
 * Every sent field of a new cabang is named.
 */
export const listChangedCabangFields = (
  before: readonly ComparedCabang[],
  after: readonly ComparedCabang[],
  changes: readonly CabangChange[],
): string[] =>
  changes.flatMap((change, place) => {
    const earlier = before.find((cabang) => cabang.id === change.cabangId);
    const later = after.find((cabang) => cabang.id === change.cabangId);
    const changed = fieldsSentIn(change).filter((field) => {
      if (isNewCabang(change)) return true;
      return JSON.stringify(earlier?.[field]) !== JSON.stringify(later?.[field]);
    });
    return changed.map((field) => `changes.${place}.${field}`);
  });

const CABANG_FIELD_OF_SERVICE = /^categories\.(\d+)\.(.+)$/;

/**
 * The name a refusal gives to a field of the saved list: the place in the sent list when the call
 * sent that cabang, else the cabang's id.
 */
export const toSentFieldName = (
  serviceField: string,
  changes: readonly CabangChange[],
  stored: readonly Pick<StoredHostedCategory, "id">[],
): string => {
  const match = CABANG_FIELD_OF_SERVICE.exec(serviceField);
  if (!match) return serviceField;
  const listPlace = Number(match[1]);
  const field = match[2];
  const storedCabang = stored[listPlace];
  const change = storedCabang
    ? changes.find((sent) => sent.cabangId === storedCabang.id)
    : changes.filter(isNewCabang)[listPlace - stored.length];
  if (change) return `changes.${changes.indexOf(change)}.${field}`;
  return storedCabang ? `cabang.${storedCabang.id}.${field}` : serviceField;
};
