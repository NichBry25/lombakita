import { resolveAppEnvironment } from "@/config/env";

// Production reads in Indonesian only. The variables are read on each call, in the order that
// src/config/env.server.ts reads them.
export function areEnglishAddressesOpen(): boolean {
  const appEnv = resolveAppEnvironment(process.env.APP_ENV ?? process.env.NEXT_PUBLIC_APP_ENV);
  return appEnv !== "production";
}
