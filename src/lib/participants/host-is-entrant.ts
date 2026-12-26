// What an owner or staff member who holds an entry in a competition is told in place of the other
// entrants' work. Pages show the sentence, services refuse with both, and forms match on the code.

export const HOST_IS_ENTRANT_CODE = "host_is_entrant";

export const HOST_IS_ENTRANT_MESSAGE =
  "Anda terdaftar di lomba ini, jadi tidak dapat melihat atau menilai peserta. Minta pemilik atau staf lain untuk melakukannya.";

// What a button shows for a request the server answered with a failure: the sentence above when
// that is the refusal, else the button's own.
export const failureMessageFrom = async (response: Response, fallback: string): Promise<string> => {
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (body?.error?.code === HOST_IS_ENTRANT_CODE) return HOST_IS_ENTRANT_MESSAGE;
  return fallback;
};
