// Arrow keys move through a list and wrap at both ends. Any other key moves nothing.
export const nextActiveIndex = (key: string, current: number, count: number): number | null => {
  if (count === 0) return null;
  if (key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowUp") return (current - 1 + count) % count;
  return null;
};
