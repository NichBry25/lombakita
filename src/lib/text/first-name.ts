// The first word of a person's name, for a greeting. Null when the name is absent or blank.
export const firstNameOf = (name: string | null | undefined): string | null => {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
};

// The greeting name: the profile's full name, then the session name, then the account's own name.
// The account read runs only when the first two give no first name.
export const greetingFirstNameOf = async (
  profileFullName: string | null | undefined,
  sessionName: string | null | undefined,
  readAccountName: () => Promise<string | null>,
): Promise<string | null> => {
  const profileFirstName = firstNameOf(profileFullName);
  if (profileFirstName) return profileFirstName;

  const sessionFirstName = firstNameOf(sessionName);
  if (sessionFirstName) return sessionFirstName;

  return firstNameOf(await readAccountName());
};
