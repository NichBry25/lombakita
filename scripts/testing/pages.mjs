/**
 * Page inventory for the design gallery. `as` selects the session; `id` becomes the file stem.
 * Every one of the 47 route segments in src/app appears at least once, in the mode(s) that
 * make it meaningful.
 */
export const PAGES = [
  // ---------------------------------------------------------------- signed out
  { id: "01-home", as: null, path: "/", label: "Landing page" },
  { id: "02-competitions", as: null, path: "/competitions", label: "Public competition listing" },
  {
    id: "03-competitions-filtered",
    as: null,
    path: "/competitions?topic=hackathon&sort=deadline_asc",
    label: "Listing with topic filter + sort",
  },
  {
    id: "04-competitions-all-status",
    as: null,
    path: "/competitions?status=all",
    label: "Listing including finished competitions",
  },
  {
    id: "05-competitions-search",
    as: null,
    path: "/competitions?q=hackathon",
    label: "Listing with search query",
  },
  {
    id: "06-detail-open",
    as: null,
    path: "/competitions/seed-academy/seed-open",
    label: "Detail — registration open (prizes, rounds, topics)",
  },
  {
    id: "07-detail-upcoming",
    as: null,
    path: "/competitions/seed-academy/seed-upcoming",
    label: "Detail — not yet open (CTA disabled)",
  },
  {
    id: "08-detail-closing",
    as: null,
    path: "/competitions/seed-academy/seed-closing",
    label: "Detail — closing soon badge",
  },
  {
    id: "09-detail-closed",
    as: null,
    path: "/competitions/seed-academy/seed-closed",
    label: "Detail — registration closed",
  },
  {
    id: "10-detail-inprogress",
    as: null,
    path: "/competitions/seed-academy/seed-inprogress",
    label: "Detail — event in progress",
  },
  {
    id: "11-detail-awaiting",
    as: null,
    path: "/competitions/seed-academy/seed-awaiting",
    label: "Detail — awaiting results",
  },
  {
    id: "12-detail-overdue",
    as: null,
    path: "/competitions/seed-academy/seed-overdue",
    label: "Detail — results overdue",
  },
  {
    id: "13-detail-done",
    as: null,
    path: "/competitions/seed-academy/seed-done",
    label: "Detail — results announced (archive stays public)",
  },
  {
    id: "14-detail-personal-org",
    as: null,
    path: "/competitions/seed-rec-min/seed-personal-open",
    label: "Detail, personal workspace organizer (stored name)",
  },
  {
    id: "14a-detail-frozen",
    as: null,
    path: "/competitions/seed-academy/seed-frozen",
    label: "Detail, frozen for staff review: the warning, the rail note, no index",
  },
  {
    id: "14b-detail-waiting",
    as: null,
    path: "/competitions/seed-academy/seed-waiting",
    label: "Detail, waiting for the organizer's date check: registration paused",
  },
  {
    id: "15-institution-public",
    as: null,
    path: "/institution/seed-academy",
    label: "Public institution page (signed out)",
  },
  { id: "16-profile-public", as: null, path: "/seed_cand_a", label: "Public user profile" },
  { id: "17-auth-login", as: null, path: "/auth/login", label: "Auth entry (method-first)" },
  {
    id: "18-auth-login-as-recruiter",
    as: null,
    path: "/auth/login?as=recruiter",
    label: "Auth entry with role hint",
  },
  {
    id: "19-auth-register-redirect",
    as: null,
    path: "/auth/register",
    label: "/auth/register → login redirect",
  },
  {
    id: "20-auth-verify-request",
    as: null,
    path: "/auth/verify-request",
    label: "Verification email sent notice",
  },
  {
    id: "22-auth-verify-email-bad",
    as: null,
    path: "/auth/verify-email?token=invalid-seed-token",
    label: "Email verification — invalid token state",
  },
  { id: "23-suspended", as: null, path: "/suspended", label: "Suspended account notice" },
  {
    id: "25-registration-anon",
    as: null,
    path: "/competitions/seed-academy/seed-open/registration",
    label: "Registration subpage while signed out",
  },
  {
    id: "26-detail-404",
    as: null,
    path: "/competitions/seed-academy/tidak-ada-slug",
    label: "Competition 404",
  },
  {
    id: "27-dev-primitives",
    as: null,
    path: "/dev/primitives",
    label: "UI primitives dev surface",
  },

  // The public legal and identity surfaces. Nothing walks the route tree, so a page that is not
  // listed here is never visited by the contrast audit, the mobile audit or the gallery, and passes
  // every one of them by never being measured. The letter suffixes keep all five inside the one
  // free slot left in the signed-out band rather than renumbering every id below.
  { id: "28-kontak", as: null, path: "/kontak", label: "Company identity and contact" },
  {
    id: "28a-syarat-ketentuan",
    as: null,
    path: "/syarat-ketentuan",
    label: "Terms of service",
  },
  {
    id: "28b-kebijakan-privasi",
    as: null,
    path: "/kebijakan-privasi",
    label: "Privacy policy",
  },
  { id: "28c-tentang", as: null, path: "/tentang", label: "About, how to register, fees" },
  { id: "28d-panduan", as: null, path: "/panduan", label: "Guide, feature map and step path" },

  // ---------------------------------------------------------------- candidate
  {
    id: "30-candidate-dashboard",
    as: "candA",
    path: "/candidate-dashboard",
    label: "Candidate dashboard",
  },
  {
    id: "26-registration-unpayable",
    as: "candA",
    path: "/competitions/seed-ventures/seed-b-unpayable/registration",
    label: "Registration subpage — paid, organiser cannot take payment",
  },
  {
    id: "32-registration-detail-docreq",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-inprog",
    label: "Registration page, Pendaftaran tab, of a lomba in progress",
  },
  {
    id: "32a-registration-tab-documents",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-inprog?tab=pembayaran-dokumen",
    label: "Registration page, Pembayaran dan dokumen tab, open document request",
  },
  {
    id: "33-registration-detail-entry",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-done",
    label: "Registration page, Pendaftaran tab, of a finished lomba",
  },
  {
    id: "33e-registration-tab-entry",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-done?tab=karya",
    label: "Registration page, Karya tab, uploaded entry",
  },
  {
    id: "33f-registration-tab-result",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-done?tab=hasil",
    label: "Registration page, Hasil tab, published result",
  },
  // The manual payment lane in each of the three states a candidate can be in. Three pages rather
  // than one because the panel renders differently in each and a single sample would audit only the
  // state that happened to be seeded.
  {
    id: "33a-payment-awaiting-transfer",
    as: "candA",
    path: "/candidate-dashboard/registrations/seed-reg-a-paid",
    label: "Registration detail — payment owed, nothing sent",
  },
  {
    id: "33b-payment-awaiting-review",
    as: "candB",
    path: "/candidate-dashboard/registrations/seed-reg-b-paid",
    label: "Registration detail — bukti transfer awaiting review",
  },
  {
    id: "33c-payment-rejected",
    as: "candC",
    path: "/candidate-dashboard/registrations/seed-reg-c-paid",
    label: "Registration detail — bukti transfer rejected, resubmittable",
  },
  {
    id: "33d-payment-frozen",
    as: "candB",
    path: "/candidate-dashboard/registrations/seed-reg-b-review",
    label: "Registration detail, frozen competition: no transfer, uploads paused",
  },
  {
    id: "34-results-list",
    as: "candA",
    path: "/candidate-dashboard/results",
    label: "Candidate results list",
  },
  {
    id: "35-result-detail",
    as: "candA",
    path: "/candidate-dashboard/results/seed-reg-a-done",
    label: "Old result address, which forwards to the Hasil tab of the registration page",
  },
  { id: "36-saved", as: "candA", path: "/saved", label: "Saved competitions" },
  {
    id: "37-inbox",
    as: "candA",
    path: "/inbox",
    label: "Notification inbox (notifs + pending invite)",
  },
  { id: "38-profile-owner", as: "candA", path: "/profile", label: "Owner profile view" },
  { id: "39-profile-edit", as: "candA", path: "/profile/edit", label: "Profile editor" },
  {
    id: "40-registration-both-mode",
    as: "candA",
    path: "/competitions/seed-academy/seed-open/registration",
    label: "Registration subpage — both modes",
  },
  {
    id: "41-registration-team-mode",
    as: "candA",
    path: "/competitions/seed-academy/seed-closing/registration",
    label: "Registration subpage — team mode",
  },
  {
    id: "41a-registration-frozen",
    as: "candA",
    path: "/competitions/seed-academy/seed-frozen/registration",
    label: "Registration subpage, frozen competition: the warning in place of the forms",
  },
  // The cancel affordance in all three states DEC-0131 distinguishes. Registered here rather than
  // folded into 40/41 because the withheld state only exists on a PRICED competition and only once
  // a bukti transfer has been filed, neither of which the free fixtures can produce.
  {
    id: "42a-registration-paid-cancellable",
    as: "candA",
    path: "/competitions/seed-academy/seed-paid/registration",
    label: "Registration subpage — paid, cancel still offered",
  },
  {
    id: "42b-registration-paid-withheld",
    as: "candB",
    path: "/competitions/seed-academy/seed-paid/registration",
    label: "Registration subpage — cancel withheld, proof under review",
  },
  {
    id: "42c-registration-paid-withheld-rejected",
    as: "candC",
    path: "/competitions/seed-academy/seed-paid/registration",
    label: "Registration subpage — cancel withheld, proof rejected",
  },
  {
    id: "42-detail-as-candidate",
    as: "candA",
    path: "/competitions/seed-academy/seed-featured",
    label: "Detail as signed-in candidate (save control)",
  },
  {
    id: "42d-detail-reported",
    as: "candB",
    path: "/competitions/seed-academy/seed-upcoming",
    label: "Detail as a candidate who already reported it: Sudah dilaporkan",
  },
  {
    id: "43-institution-public-as-candidate",
    as: "candA",
    path: "/institution/seed-academy",
    label: "Public institution page as candidate",
  },
  {
    id: "44-verify-role-recruiter",
    as: "candA",
    path: "/auth/verify-role?as=recruiter",
    label: "Host step, Mulai menyelenggarakan kompetisi",
  },
  { id: "46-post-login", as: "candA", path: "/auth/post-login", label: "Post-login forwarder" },
  {
    id: "47-candidate-on-institution",
    as: "candA",
    path: "/institution/seed-academy/competitions",
    label: "Candidate hitting an institution surface (guard)",
  },
  {
    id: "48-registration-team-captain",
    as: "candC",
    path: "/competitions/seed-academy/seed-upcoming/registration",
    label: "Registration subpage — forming team as captain",
  },

  // ---------------------------------------------------------------- recruiter
  {
    id: "50-recruiter-dashboard-elev",
    as: "recElev",
    path: "/recruiter-dashboard",
    label: "Recruiter dashboard — Trusted (elevated)",
  },
  {
    id: "51-institution-board",
    as: "recElev",
    path: "/institution/seed-academy",
    label: "Institution management board",
  },
  // DEC-0170's organiser panel. Paired with 51 above, which is the verified institution and must
  // NOT show it.
  {
    id: "51b-institution-board-unpayable",
    as: "recElev",
    path: "/institution/seed-ventures",
    label: "Institution board — cannot charge (all three blockers)",
  },
  {
    id: "52-institution-public-preview",
    as: "recElev",
    path: "/institution/seed-academy?tampilan=publik",
    label: "Owner previewing the public page",
  },
  {
    id: "53-institution-competitions",
    as: "recElev",
    path: "/institution/seed-academy/competitions",
    label: "Institution competition list (phase filters)",
  },
  {
    id: "54-competition-new",
    as: "recElev",
    path: "/institution/seed-academy/competitions/new",
    label: "Create competition form",
  },
  {
    id: "55-competition-detail-mgmt",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open",
    label: "Competition management detail",
  },
  {
    id: "55a-competition-detail-frozen",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-frozen",
    label: "Competition management detail, frozen: the staff banner and the held controls",
  },
  {
    id: "55b-competition-detail-waiting",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-waiting",
    label: "Competition management detail, waiting: the date check banner and Tampilkan lagi",
  },
  {
    id: "56-competition-edit",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open/edit",
    label: "Competition editor (published — immutable fields)",
  },
  {
    id: "56a-competition-edit-frozen",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-frozen/edit",
    label: "Competition editor, frozen: every field and Simpan held",
  },
  {
    id: "57-competition-edit-draft",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit",
    label: "Competition editor (draft — all fields open)",
  },
  // Registered separately from 56/57 because only a PAID competition renders the fee disclosure:
  // three figures and an acknowledgement that exist on no other editor.
  {
    id: "57b-competition-edit-paid",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-paid/edit?langkah=4",
    label: "Competition editor — paid, with fee disclosure",
  },
  {
    id: "57c-competition-edit-draft-basics",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit?langkah=1",
    label: "Competition editor (draft, step 1 Informasi dasar)",
  },
  {
    id: "57d-competition-edit-draft-participants",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit?langkah=2",
    label: "Competition editor (draft, step 2 Peserta)",
  },
  {
    id: "57e-competition-edit-draft-schedule",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit?langkah=3",
    label: "Competition editor (draft, step 3 Jadwal)",
  },
  {
    id: "57f-competition-edit-draft-prizes-fee",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit?langkah=4",
    label: "Competition editor (draft, step 4 Hadiah dan biaya)",
  },
  {
    id: "57g-competition-edit-draft-review",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-draft/edit?langkah=5",
    label: "Competition editor (draft, step 5 Tinjau dan terbitkan)",
  },
  {
    id: "57h-competition-edit-published-participants",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open/edit?langkah=2",
    label: "Competition editor (published, section Peserta, minimum locked)",
  },
  {
    id: "57i-competition-edit-published-schedule",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open/edit?langkah=3",
    label: "Competition editor (published, section Jadwal, registration close locked)",
  },
  {
    id: "58-participants",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open/participants",
    label: "Participants console",
  },
  {
    id: "58a-participants-suspended",
    as: "recElev",
    path: "/institution/seed-suspended-org/competitions/seed-susp-open/participants",
    label: "Participants console of a suspended workspace: no export",
  },
  {
    id: "59-participants-done",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-done/participants",
    label: "Participants console — finished competition",
  },
  {
    id: "60-participant-review",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-done/participants/seed-reg-a-done",
    label: "Participant review + result + documents",
  },
  {
    id: "61-participation-decision",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-closed/participants",
    label: "Minimum-entry decision surface",
  },
  // The organiser's verdict queue. Registered as ONE page carrying all three proof states at once
  // (pending, verified and rejected) because the tones for the settled two render nowhere else, and
  // an unmeasured tone is how a badge that styles nothing survives a full audit.
  {
    id: "61b-payment-verification",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-paid/payments",
    label: "Bukti transfer verification queue",
  },
  {
    id: "61c-payment-verification-empty",
    as: "recElev",
    path: "/institution/seed-academy/competitions/seed-open/payments",
    label: "Bukti transfer queue — nothing submitted yet",
  },
  {
    id: "61d-institution-fee-statement",
    as: "recElev",
    path: "/institution/seed-academy/fees",
    label: "Fee statement — what the institution owes Lombakita, priced at each accrual's own rate",
  },
  {
    id: "61e-institution-fee-statement-empty",
    as: "recMin",
    path: "/institution/seed-kolektif/fees",
    label: "Fee statement before an institution has charged anyone",
  },
  {
    id: "62-institution-team",
    as: "recElev",
    path: "/institution/seed-academy/team",
    label: "Institution members & invitations",
  },
  {
    id: "63-institution-settings",
    as: "recElev",
    path: "/institution/seed-academy/settings",
    label: "Institution settings",
  },
  {
    id: "64-institution-verification-full",
    as: "recElev",
    path: "/institution/seed-academy/verification",
    label: "Institution verification — verified panel",
  },
  {
    id: "65-institution-verification-pending",
    as: "recElev",
    path: "/institution/seed-ventures/verification",
    label: "Institution verification — pending panel",
  },
  {
    id: "65b-institution-verification-domain",
    as: "recMin",
    path: "/institution/seed-lingkar/verification",
    label: "Tick page, ticked by Email organisasi with the name check waiting",
  },
  {
    id: "65c-institution-verification-instagram-pending",
    as: "recRej",
    path: "/institution/seed-rec-rej/verification",
    label: "Tick page, an Instagram request waiting for staff",
  },
  {
    id: "66-institution-audit-log",
    as: "recElev",
    path: "/institution/seed-academy/audit-log",
    label: "Institution audit log",
  },
  {
    id: "67-institution-create",
    as: "recElev",
    path: "/institution/create",
    label: "Create workspace, any of the five kinds",
  },
  {
    id: "69-institution-board-pending",
    as: "recElev",
    path: "/institution/seed-ventures",
    label: "Institution board — pending verification",
  },
  {
    id: "70-institution-board-suspended",
    as: "recElev",
    path: "/institution/seed-suspended-org",
    label: "Institution board — suspended institution",
  },
  {
    id: "71-recruiter-dashboard-min",
    as: "recMin",
    path: "/recruiter-dashboard",
    label: "Host dashboard, a host check waiting on its draft",
  },
  {
    id: "72-personal-institution-board",
    as: "recMin",
    path: "/institution/seed-rec-min",
    label: "Personal workspace board",
  },
  {
    id: "73-personal-upgrade",
    as: "recMin",
    path: "/institution/seed-rec-min/verification",
    label: "Tick page of a personal workspace",
  },
  {
    id: "74-personal-settings",
    as: "recMin",
    path: "/institution/seed-rec-min/settings",
    label: "Personal workspace settings, name and address editable",
  },
  {
    id: "75-recruiter-dashboard-rejected",
    as: "recRej",
    path: "/recruiter-dashboard",
    label: "Host dashboard, not trusted after a staff turn-down",
  },
  {
    id: "76-recruiter-dashboard-draft",
    as: "recDraft",
    path: "/recruiter-dashboard",
    label: "Host dashboard, not trusted, with the Email organisasi field",
  },
  {
    id: "77-inbox-recruiter-invite",
    as: "recRej",
    path: "/inbox",
    label: "Inbox with a pending institution invitation",
  },
  {
    id: "78-dual-dashboard",
    as: "dual",
    path: "/candidate-dashboard",
    label: "Dual-role account on the candidate side",
  },
  {
    id: "79-dual-recruiter",
    as: "dual",
    path: "/recruiter-dashboard",
    label: "Dual-role account on the recruiter side",
  },

  // ---------------------------------------------------------------- platform ops
  { id: "80-admin-hub", as: "ops", path: "/admin", label: "Platform ops hub" },
  {
    id: "81-admin-institutions",
    as: "ops",
    path: "/admin/institutions",
    label: "Institution verification table",
  },
  {
    id: "82-admin-moderation",
    as: "ops",
    path: "/admin/moderation",
    label: "Moderation & lookup console",
  },
  {
    id: "83-admin-moderation-user",
    as: "ops",
    path: "/admin/moderation?email=seed.cand.a@seed.lombakita.local",
    label: "Moderation — user lookup result",
  },
  {
    id: "83b-admin-moderation-host",
    as: "ops",
    path: "/admin/moderation?email=seed.rec.elev@seed.lombakita.local",
    label: "Moderation, a trusted host with the trust removal control",
  },
  {
    id: "84-admin-featured",
    as: "ops",
    path: "/admin/featured",
    label: "Featured placement controls",
  },
  {
    id: "85b-admin-host-checks",
    as: "ops",
    path: "/admin/host-checks",
    label: "Staff host check queue",
  },
  {
    id: "86-admin-host-checks-centang",
    as: "ops",
    path: "/admin/host-checks?tab=centang",
    label: "Staff queue, Centang tab: tick requests, name checks and running proofs",
  },
  {
    id: "86a-admin-host-checks-laporan",
    as: "ops",
    path: "/admin/host-checks?tab=laporan",
    label: "Staff queue, Laporan tab: an open report, an overdue freeze and a fraud cascade",
  },
  {
    id: "86b-finance-fee-rules",
    as: "finOps",
    path: "/finance/fee-rules",
    label: "finance_ops platform fee rule administration",
  },
  {
    id: "86c-finance-held-payments",
    as: "finOps",
    path: "/finance/payments/tertahan",
    label: "Held payments for finance_ops, with the bukti transfer void",
  },
  {
    id: "87a-finance-disputes",
    as: "finOps",
    path: "/finance/payments",
    label: "finance_ops dispute list (read-only, cross-tenant)",
  },
  {
    id: "87b-finance-dispute-detail",
    as: "finOps",
    path: "/finance/payments/seed-pay-b",
    label: "finance_ops dispute detail with attempt history",
  },
  {
    id: "87-ops-on-candidate-surface",
    as: "ops",
    path: "/candidate-dashboard",
    label: "Operational account denied a participant surface",
  },
  {
    id: "88-ops-home",
    as: "ops",
    path: "/",
    label: "Landing page as operational account (nav withheld)",
  },

  // ---------------------------------------------------------------- MFA gate
  // Rendered by accounts deliberately left INSIDE the gate — `seed_ops_enrol` holds no factor and
  // `seed_ops_chal` holds one with no satisfied claim, so each lands on its own surface rather than
  // being redirected past it.
  {
    id: "90-mfa-enroll",
    as: "opsEnrol",
    path: "/auth/mfa/enroll",
    label: "MFA enrolment — QR, secret, recovery codes",
  },
  {
    id: "91-mfa-challenge",
    as: "opsChal",
    path: "/auth/mfa/challenge",
    label: "MFA challenge — code entry + recovery link",
  },
  {
    id: "92-mfa-gate-redirect",
    as: "opsEnrol",
    path: "/admin",
    label: "Guarded surface redirecting an un-enrolled operator",
  },

  // ---------------------------------------------------------------- password recovery
  // The reset page does not judge its token on load, so a placeholder renders the form itself.
  {
    id: "93-auth-forgot-password",
    as: null,
    path: "/auth/forgot-password",
    label: "Forgot password — request a reset link",
  },
  {
    id: "94-auth-reset-password",
    as: null,
    path: "/auth/reset-password?token=seed-placeholder-token",
    label: "Reset password — new password form",
  },
  {
    id: "95-auth-reset-password-no-token",
    as: null,
    path: "/auth/reset-password",
    label: "Reset password — link without a token",
  },
  {
    id: "96-auth-change-password",
    as: "candA",
    path: "/auth/change-password",
    label: "Change password — signed-in form",
  },

  // ---------------------------------------------------------------- connected apps
  // A request the page accepts, so that the consent itself renders. Only the shape of
  // code_challenge is checked there.
  {
    id: "97-oauth-authorize",
    as: "candA",
    path:
      "/oauth/authorize?client_id=https%3A%2F%2Fclaude.ai%2Foauth%2Fmcp-oauth-client-metadata" +
      "&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&response_type=code" +
      `&code_challenge=${"A".repeat(43)}&code_challenge_method=S256&state=page-audit`,
    label: "Allow Claude to use the account",
  },
  { id: "98-connected-apps", as: "candA", path: "/connected-apps", label: "Connected apps" },
];
