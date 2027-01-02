/** Counted notices that stay because no release inside the current major version repairs them. */
import type { KnownNotice } from "./package-notices";

export const KNOWN_PACKAGE_NOTICES: readonly KnownNotice[] = [
  {
    advisory: "GHSA-ph72-6qx5-m2gq",
    packageName: "glob",
    onLiveSite: true,
    reason: "@sentry/nextjs 11 brings in glob 14, and no glob 14 repairs it.",
  },
  {
    advisory: "GHSA-w4g8-mp59-hhc3",
    packageName: "glob",
    onLiveSite: true,
    reason: "@sentry/nextjs 11 brings in glob 14, and no glob 14 repairs it.",
  },
];
