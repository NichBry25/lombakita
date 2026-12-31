/** Counted notices that stay because no release inside the current major version repairs them. */
import type { KnownNotice } from "./package-notices";

export const KNOWN_PACKAGE_NOTICES: readonly KnownNotice[] = [
  {
    advisory: "GHSA-r9w7-75q6-r884",
    packageName: "cron-parser",
    onLiveSite: true,
    reason: "bullmq 5 brings it in, and bullmq 6 repairs it.",
  },
  {
    advisory: "GHSA-rfgr-cjwv-66j6",
    packageName: "semver",
    onLiveSite: true,
    reason: "bullmq 5 brings it in, and bullmq 6 repairs it.",
  },
  {
    advisory: "GHSA-qxr8-q827-836c",
    packageName: "glob",
    onLiveSite: true,
    reason: "@sentry/nextjs 10 brings it in, and @sentry 11 repairs it.",
  },
  {
    advisory: "GHSA-ph72-6qx5-m2gq",
    packageName: "glob",
    onLiveSite: true,
    reason: "@sentry/nextjs 10 brings it in, and the glob 14 that @sentry 11 uses still has it.",
  },
  {
    advisory: "GHSA-w4g8-mp59-hhc3",
    packageName: "glob",
    onLiveSite: true,
    reason: "@sentry/nextjs 10 brings it in, and the glob 14 that @sentry 11 uses still has it.",
  },
  {
    advisory: "GHSA-g3hv-75wg-m249",
    packageName: "minimatch",
    onLiveSite: true,
    reason: "@sentry/nextjs 10 brings it in, and @sentry 11 repairs it.",
  },
  {
    advisory: "GHSA-c859-jr93-m5j4",
    packageName: "minimatch",
    onLiveSite: true,
    reason: "@sentry/nextjs 10 brings it in, and @sentry 11 repairs it.",
  },
  {
    advisory: "GHSA-wp8c-jm64-5g84",
    packageName: "parse5",
    onLiveSite: false,
    reason: "jsdom 26 brings it in for the tests, and jsdom 31 repairs it.",
  },
  {
    advisory: "GHSA-5gmw-xhrv-c9v3",
    packageName: "tinypool",
    onLiveSite: false,
    reason: "vitest 3 brings it in for the tests, and vitest 5 repairs it.",
  },
  {
    advisory: "GHSA-85c8-ppgw-ccpr",
    packageName: "tinypool",
    onLiveSite: false,
    reason: "vitest 3 brings it in for the tests, and vitest 5 repairs it.",
  },
];
