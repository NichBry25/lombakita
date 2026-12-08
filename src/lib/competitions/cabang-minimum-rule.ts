import { MINIMUM_ONLY_LOWERED_MESSAGE } from "@/lib/competitions/publish-locks";

// A number appearing or disappearing is not a lowering, so a minimum can neither be given to a
// cabang that had none nor be taken away.
export const isMinimumLowered = (stored: number | null, requested: number | null): boolean =>
  stored !== null && requested !== null && requested < stored;

// The close instant itself is already closed. A cabang with no close has not closed.
export const isMinimumOpenToLowering = (
  cabang: { closeAt: Date | null; isCancelledOrConfirmed: boolean },
  at: Date,
): boolean => {
  if (cabang.isCancelledOrConfirmed) return false;
  if (cabang.closeAt === null) return true;
  return at.getTime() < cabang.closeAt.getTime();
};

// The editor's check of a typed minimum. A blank field means "no minimum".
export const minimumEditMessageOf = (
  typedValue: string,
  storedMinimum: number | null,
): string | null => {
  const trimmed = typedValue.trim();
  if (trimmed === "") return storedMinimum === null ? null : MINIMUM_ONLY_LOWERED_MESSAGE;
  const typedNumber = Number(trimmed);
  if (!Number.isFinite(typedNumber)) return MINIMUM_ONLY_LOWERED_MESSAGE;
  if (typedNumber === storedMinimum) return null;
  if (isMinimumLowered(storedMinimum, typedNumber)) return null;
  return MINIMUM_ONLY_LOWERED_MESSAGE;
};
