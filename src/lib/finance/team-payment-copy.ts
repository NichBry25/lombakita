// What a team member reads about the one transfer a team makes. Pure strings, shared by the proof
// service's refusal, the payment view and the payment panel.

export const TEAM_ONE_TRANSFER_NOTICE =
  "Satu kali transfer untuk seluruh tim. Pastikan hanya satu anggota yang mentransfer.";

export const teamProofSentByNotice = (senderName: string): string =>
  `Bukti transfer sudah dikirim oleh ${senderName}.`;

export const teamProofAlreadySentMessage = (senderName: string): string =>
  `Bukti transfer tim ini sudah dikirim oleh ${senderName}. Jika Anda juga sudah mentransfer, hubungi penyelenggara.`;
