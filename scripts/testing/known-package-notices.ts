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
  {
    advisory: "GHSA-g3hv-75wg-m249",
    packageName: "minimatch",
    onLiveSite: false,
    reason:
      "@vitest/coverage-v8 3 brings it in for the tests, and @vitest/coverage-v8 5 repairs it.",
  },
  {
    advisory: "GHSA-c859-jr93-m5j4",
    packageName: "minimatch",
    onLiveSite: false,
    reason:
      "@vitest/coverage-v8 3 brings it in for the tests, and @vitest/coverage-v8 5 repairs it.",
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
