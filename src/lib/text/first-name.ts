// The first word of a person's name, for a greeting. Null when the name is absent or blank.
export const firstNameOf = (name: string | null | undefined): string | null => {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
};
