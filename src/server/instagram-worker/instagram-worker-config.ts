import { assertServerOnly } from "@/server/runtime/assert-server-only";

assertServerOnly("server/instagram-worker/instagram-worker-config");

import { DEPLOY_ENV_KEY_SPECS } from "@/config/env-shape";
import type { ServerEnv } from "@/config/env.server";
import type { InstagramGraphCredentials } from "@/server/instagram-worker/instagram-graph-client";

export type InstagramWorkerSettingKey =
  | "INSTAGRAM_DISCOVERY_TOKEN"
  | "INSTAGRAM_BUSINESS_ACCOUNT_ID"
  | "ANTHROPIC_API_KEY";

export type InstagramWorkerConfig =
  | { ok: true; credentials: InstagramGraphCredentials }
  | { ok: false; problemKeys: InstagramWorkerSettingKey[] };

type InstagramWorkerSettings = Pick<
  ServerEnv,
  "instagramDiscoveryToken" | "instagramBusinessAccountId" | "anthropicApiKey"
>;

const TOKEN_PATTERN = /^[A-Za-z0-9_.-]{20,}$/;
const BUSINESS_ACCOUNT_ID_PATTERN = /^[0-9]{5,30}$/;

const takesTheAnthropicKeyShape = (value: string): boolean => {
  const spec = DEPLOY_ENV_KEY_SPECS.find((entry) => entry.key === "ANTHROPIC_API_KEY");
  if (!spec?.rule) return false;
  return spec.rule.accepts(value, "production");
};

const takesShape = (value: string | undefined, shape: RegExp): boolean =>
  value !== undefined && shape.test(value);

// A wrong value ends one run with its setting named, never the value, and never stops the worker from booting.
export const readInstagramWorkerConfig = (env: InstagramWorkerSettings): InstagramWorkerConfig => {
  const { instagramDiscoveryToken, instagramBusinessAccountId, anthropicApiKey } = env;
  const problemKeys: InstagramWorkerSettingKey[] = [];

  if (!takesShape(instagramDiscoveryToken, TOKEN_PATTERN)) {
    problemKeys.push("INSTAGRAM_DISCOVERY_TOKEN");
  }
  if (!takesShape(instagramBusinessAccountId, BUSINESS_ACCOUNT_ID_PATTERN)) {
    problemKeys.push("INSTAGRAM_BUSINESS_ACCOUNT_ID");
  }
  if (anthropicApiKey === undefined || !takesTheAnthropicKeyShape(anthropicApiKey)) {
    problemKeys.push("ANTHROPIC_API_KEY");
  }

  if (problemKeys.length > 0 || !instagramDiscoveryToken || !instagramBusinessAccountId) {
    return { ok: false, problemKeys };
  }

  return {
    ok: true,
    credentials: { token: instagramDiscoveryToken, businessAccountId: instagramBusinessAccountId },
  };
};
