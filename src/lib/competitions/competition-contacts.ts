// The contact persons of a hosted competition. The server, the editor and the competition page
// read it, so it imports nothing.

export const MAX_COMPETITION_CONTACTS = 10;
export const MAX_CONTACT_NAME_LENGTH = 100;
export const MAX_CONTACT_ROLE_LENGTH = 100;

// What an edit save of a published hosted competition says when no contact person is left. Every
// editor part that saves such a competition maps competition_organizer_contact_missing to it.
export const CONTACT_REQUIRED_TO_SAVE_MESSAGE =
  "Tambahkan minimal satu kontak panitia sebelum menyimpan.";

export type CompetitionContactInput = { name: string; phone: string; roleLabel: string };

export type CompetitionContactView = CompetitionContactInput & { id: string };

export const formatContactPhone = (dialDigits: string): string => `+${dialDigits}`;

export const buildContactWhatsAppHref = (dialDigits: string): string =>
  `https://wa.me/${dialDigits}`;
