export type HeaderProfiles = {
  candidate: boolean;
  recruiter: boolean;
};

type HeaderDashboardRow = {
  key: string;
  href: string;
  menuLabel: string;
  sheetLabel: string;
  // The profile the row's page needs and where an account without it signs up for it. Null for a
  // page every participant account may open.
  activation: { profile: keyof HeaderProfiles; href: string } | null;
};

// A profile the account lacks is not hidden. The row stays and leads to the same role sign-up form
// that the dashboard itself redirects to.
export const HEADER_DASHBOARD_ROWS: readonly HeaderDashboardRow[] = [
  {
    key: "candidate",
    href: "/candidate-dashboard",
    menuLabel: "Kandidat",
    sheetLabel: "Dasbor kandidat",
    activation: { profile: "candidate", href: "/auth/verify-role?as=candidate" },
  },
  {
    key: "recruiter",
    href: "/recruiter-dashboard",
    menuLabel: "Penyelenggara",
    sheetLabel: "Dasbor penyelenggara",
    activation: { profile: "recruiter", href: "/auth/verify-role?as=recruiter" },
  },
  {
    key: "reposts",
    href: "/repost",
    menuLabel: "Repost saya",
    sheetLabel: "Repost saya",
    activation: null,
  },
];

export function resolveDashboardRowTarget(row: HeaderDashboardRow, profiles: HeaderProfiles) {
  const needsActivation = row.activation !== null && !profiles[row.activation.profile];
  return {
    href: needsActivation && row.activation !== null ? row.activation.href : row.href,
    needsActivation,
  };
}

export function isOnDashboardRow(pathname: string, row: HeaderDashboardRow) {
  return pathname.startsWith(row.href);
}
