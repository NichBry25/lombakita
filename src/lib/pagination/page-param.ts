// A page number from the address: absent means the first page, and anything but a whole number
// from 1 up (0, a negative, a fraction, text) is refused as null (LAUNCH-D753).
export const parsePageParam = (raw: string | string[] | undefined): number | null => {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined) return 1;
  if (!/^[1-9][0-9]{0,8}$/.test(value)) return null;
  return Number(value);
};
