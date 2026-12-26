// What a team member is told when the team's one transfer proof was already sent by another member.
// A pure string, sent by the proof service's refusal.

export const teamProofAlreadySentMessage = (senderName: string): string =>
  `Bukti transfer tim ini sudah dikirim oleh ${senderName}. Jika Anda juga sudah mentransfer, hubungi penyelenggara.`;
