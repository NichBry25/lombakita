const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

export const waitingDaysOf = (sentAt: Date | string, now: Date): number => {
  const sentMoment = new Date(sentAt);
  const elapsedDays = Math.floor((now.getTime() - sentMoment.getTime()) / MILLISECONDS_PER_DAY);
  return Math.max(0, elapsedDays);
};

export const waitingLabelOf = (overdue: boolean, days: number): string => {
  const lead = overdue ? "Terlambat" : "Menunggu";
  if (days === 0) return `${lead} hari ini`;
  return `${lead} ${days} hari`;
};
