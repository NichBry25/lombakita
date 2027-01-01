import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
  // The file AGENTS.md belongs to people, and `next dev` would otherwise write a block of its own into it.
  agentRules: false,
  async headers() {
    return [
      // The page that gives an outside app access must not be shown inside another site's frame.
      {
        source: "/oauth/authorize",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
        ],
      },
      // The address of this page holds the reset token, which no other request may carry along.
      {
        source: "/auth/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  silent: true,
  telemetry: false,
});
