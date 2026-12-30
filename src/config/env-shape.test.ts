// @vitest-environment node

import { describe, expect, it } from "vitest";
import { CANONICAL_SITE_ORIGIN } from "@/config/company";
import {
  DEPLOY_ENV_KEY_SPECS,
  findDeployConfigProblems,
  type DeployConfigProblem,
} from "@/config/env-shape";

const ACCOUNT_ID = "a".repeat(32);

const wellFormedEnv = (): Record<string, string> => ({
  DATABASE_URL: "postgresql://user:pass@ep-cool-1.ap-southeast-1.aws.neon.tech/lombakita",
  MIGRATION_DATABASE_URL:
    "postgresql://migrate:pass@ep-cool-1.ap-southeast-1.aws.neon.tech/lombakita",
  AUTH_SECRET: "x".repeat(44),
  REDIS_URL: "redis://default:secret@caboose.proxy.rlwy.net:29765",
  MEILISEARCH_HOST: "https://meilisearch-production.up.railway.app",
  MEILISEARCH_API_KEY: "b".repeat(64),
  R2_ENDPOINT: `https://${ACCOUNT_ID}.r2.cloudflarestorage.com`,
  R2_BUCKET: "lombakita-prod",
  R2_ACCESS_KEY_ID: "c".repeat(32),
  R2_SECRET_ACCESS_KEY: "d".repeat(64),
  RESEND_API_KEY: "re_abcdef123456",
  ANTHROPIC_API_KEY: `sk-ant-${"e".repeat(40)}`,
  AUTH_EMAIL_FROM: "noreply@mail.lombakita.com",
  APP_BASE_URL: "https://lombakita.com",
  AUTH_URL: "https://lombakita.com",
  NEXTAUTH_URL: "https://lombakita.com",
  NEXT_PUBLIC_APP_URL: "https://lombakita.com",
  GOOGLE_CLIENT_ID: "879773801478-abc.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "GOCSPX-abcdefghijklmnop",
  SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
  NEXT_PUBLIC_SENTRY_DSN: "https://key@o1.ingest.sentry.io/2",
  MFA_SECRET_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  HOST_IDENTITY_HASH_KEY: Buffer.alloc(32, 8).toString("base64"),
});

const errorsIn = (problems: DeployConfigProblem[]): DeployConfigProblem[] =>
  problems.filter((problem) => problem.severity === "error");

const problemFor = (
  problems: DeployConfigProblem[],
  key: string,
): DeployConfigProblem | undefined => problems.find((problem) => problem.key === key);

describe("findDeployConfigProblems", () => {
  it("reports nothing for a fully provisioned production environment", () => {
    expect(findDeployConfigProblems(wellFormedEnv(), "production")).toEqual([]);
  });

  // The exact fault that shipped: the whole `.env` line pasted into Vercel's value field. It is a
  // non-empty string, so isR2Available() passed it and uploads threw 500 instead of degrading.
  it("catches a value that repeats its own variable name", () => {
    const env = {
      ...wellFormedEnv(),
      R2_ENDPOINT: `R2_ENDPOINT=https://${ACCOUNT_ID}.r2.cloudflarestorage.com`,
    };

    const problem = problemFor(findDeployConfigProblems(env, "production"), "R2_ENDPOINT");

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("repeats its own variable name");
  });

  // The Railway fault: a literal <account-id> that cleared every presence check.
  it("catches an unsubstituted angle-bracket placeholder", () => {
    const env = {
      ...wellFormedEnv(),
      R2_ENDPOINT: "https://<account-id>.r2.cloudflarestorage.com",
    };

    const problem = problemFor(findDeployConfigProblems(env, "production"), "R2_ENDPOINT");

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("unsubstituted placeholder");
    expect(problem?.problem).not.toContain("account-id");
  });

  // The message is printed to a CI log. GitHub masks a whole secret, never a substring of one, so
  // a fragment of the value in the message is a leak.
  it.each([
    ["an angle-bracket token", "p4ss-<zz-sentinel>-tail"],
    ["replace-me", "p4ss-replace-me-zz-sentinel"],
    ["change_me", "p4ss.change_me.zz-sentinel"],
    ["the word placeholder", "p4ss placeholder zz-sentinel"],
    ["TODO", "p4ss TODO zz-sentinel"],
  ])("never prints any part of the value when %s is matched", (_label, value) => {
    const problems = findDeployConfigProblems(
      { ...wellFormedEnv(), R2_ACCESS_KEY_ID: value },
      "production",
    );
    const problem = problemFor(problems, "R2_ACCESS_KEY_ID");

    expect(problem?.problem).toBe("value still contains an unsubstituted placeholder");
    expect(JSON.stringify(problems)).not.toContain("zz-sentinel");
    expect(JSON.stringify(problems)).not.toContain("p4ss");
  });

  it.each([
    ["replace-me", "R2_ACCESS_KEY_ID"],
    ["placeholder", "R2_BUCKET"],
  ])("catches the %s placeholder token", (token, key) => {
    const problem = problemFor(
      findDeployConfigProblems({ ...wellFormedEnv(), [key]: token }, "production"),
      key,
    );

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("placeholder");
  });

  it("catches quote wrapping and stray whitespace", () => {
    const env = {
      ...wellFormedEnv(),
      R2_BUCKET: '"lombakita-prod"',
      MEILISEARCH_API_KEY: ` ${"b".repeat(64)} `,
    };

    const problems = findDeployConfigProblems(env, "production");

    expect(problemFor(problems, "R2_BUCKET")?.problem).toContain("wrapped in quotes");
    expect(problemFor(problems, "MEILISEARCH_API_KEY")?.problem).toContain("whitespace");
  });

  it.each([
    ["DATABASE_URL", "mysql://user:pass@host/db"],
    ["DATABASE_URL", "postgresql://user:pass@host"],
    ["REDIS_URL", "http://host:6379"],
    ["R2_ENDPOINT", "https://lombakita-prod.r2.cloudflarestorage.com"],
    ["R2_ACCESS_KEY_ID", "not-hex"],
    ["R2_SECRET_ACCESS_KEY", "c".repeat(32)],
    ["RESEND_API_KEY", "abcdef123456"],
    ["MEILISEARCH_HOST", "meilisearch.railway.app"],
    ["APP_BASE_URL", "https://lombakita.com/app"],
    ["AUTH_URL", "http://lombakita.com"],
    ["AUTH_SECRET", "too-short"],
    ["AUTH_EMAIL_FROM", "noreply"],
    ["AUTH_EMAIL_FROM", "noreply@localhost"],
    ["AUTH_EMAIL_FROM", "noreply@auth.lombakita.com, ops@lombakita.com"],
  ])("rejects a malformed %s", (key, value) => {
    const problem = problemFor(
      findDeployConfigProblems({ ...wellFormedEnv(), [key]: value }, "production"),
      key,
    );

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("does not look like");
  });

  it.each([["noreply@auth.lombakita.com"], ["noreply@preview-auth.lombakita.com"]])(
    "accepts %s as a sender",
    (value) => {
      const problems = findDeployConfigProblems(
        { ...wellFormedEnv(), AUTH_EMAIL_FROM: value },
        "production",
      );

      expect(problemFor(problems, "AUTH_EMAIL_FROM")).toBeUndefined();
    },
  );

  // Resend accepts a display name, but the placeholder check owns angle brackets and runs first.
  // Pinned so the interaction is a documented refusal rather than a surprise during a deploy.
  it("refuses a display-name sender, as a placeholder rather than a shape failure", () => {
    const problem = problemFor(
      findDeployConfigProblems(
        { ...wellFormedEnv(), AUTH_EMAIL_FROM: "Lombakita <noreply@auth.lombakita.com>" },
        "production",
      ),
      "AUTH_EMAIL_FROM",
    );

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("placeholder");
  });

  it("treats a missing required key as an error", () => {
    const env = wellFormedEnv();
    delete env.R2_BUCKET;

    expect(problemFor(findDeployConfigProblems(env, "production"), "R2_BUCKET")).toEqual({
      key: "R2_BUCKET",
      severity: "error",
      problem: "not set",
    });
  });

  it("treats an empty string exactly as an absent value", () => {
    const env = { ...wellFormedEnv(), R2_BUCKET: "" };

    expect(problemFor(findDeployConfigProblems(env, "production"), "R2_BUCKET")?.problem).toBe(
      "not set",
    );
  });

  // Preview resolves its base URL from VERCEL_URL per deployment, so absence there is correct.
  it("requires a base URL in production but not in preview", () => {
    const env = wellFormedEnv();
    delete env.APP_BASE_URL;
    delete env.AUTH_URL;

    expect(problemFor(findDeployConfigProblems(env, "production"), "APP_BASE_URL")?.severity).toBe(
      "error",
    );
    expect(problemFor(findDeployConfigProblems(env, "preview"), "APP_BASE_URL")?.severity).toBe(
      "warning",
    );
  });

  it("warns without failing when optional integrations are absent", () => {
    const env = wellFormedEnv();
    delete env.GOOGLE_CLIENT_ID;
    delete env.GOOGLE_CLIENT_SECRET;
    delete env.SENTRY_DSN;
    delete env.NEXT_PUBLIC_SENTRY_DSN;

    const problems = findDeployConfigProblems(env, "production");

    expect(errorsIn(problems)).toEqual([]);
    expect(problems.map((problem) => problem.key)).toEqual([
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "SENTRY_DSN",
      "NEXT_PUBLIC_SENTRY_DSN",
    ]);
  });

  describe("ANTHROPIC_API_KEY", () => {
    it("is pinned in the key specs and required in preview and production", () => {
      const spec = DEPLOY_ENV_KEY_SPECS.find((entry) => entry.key === "ANTHROPIC_API_KEY");

      expect(spec?.requiredIn).toEqual(["preview", "production"]);
    });

    it("is an error when absent in preview and in production", () => {
      const env = wellFormedEnv();
      delete env.ANTHROPIC_API_KEY;

      for (const environment of ["preview", "production"] as const) {
        expect(problemFor(findDeployConfigProblems(env, environment), "ANTHROPIC_API_KEY")).toEqual(
          { key: "ANTHROPIC_API_KEY", severity: "error", problem: "not set" },
        );
      }
    });

    it.each([
      ["a key of another provider", "re_abcdef1234567890abcdef"],
      ["a key too short to be one", "sk-ant-short"],
      ["a key with a space inside", `sk-ant-${"e".repeat(20)} ${"e".repeat(20)}`],
    ])("refuses %s, and never prints the value", (_label, value) => {
      const problems = findDeployConfigProblems(
        { ...wellFormedEnv(), ANTHROPIC_API_KEY: value },
        "production",
      );
      const problem = problemFor(problems, "ANTHROPIC_API_KEY");

      expect(problem?.severity).toBe("error");
      expect(problem?.problem).toContain("does not look like");
      expect(JSON.stringify(problems)).not.toContain(value);
    });
  });

  it("catches an MFA_SECRET_ENCRYPTION_KEY that does not decode to 32 bytes", () => {
    const env = {
      ...wellFormedEnv(),
      MFA_SECRET_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64"),
    };

    const problem = problemFor(
      findDeployConfigProblems(env, "production"),
      "MFA_SECRET_ENCRYPTION_KEY",
    );

    expect(problem?.severity).toBe("error");
    expect(problem?.problem).toContain("32 raw bytes");
  });

  it("catches a HOST_IDENTITY_HASH_KEY that does not decode to 32 bytes, and never prints it", () => {
    const shortKey = Buffer.alloc(16, 3).toString("base64");
    const env = { ...wellFormedEnv(), HOST_IDENTITY_HASH_KEY: shortKey };

    const problems = findDeployConfigProblems(env, "production");

    expect(problemFor(problems, "HOST_IDENTITY_HASH_KEY")).toEqual({
      key: "HOST_IDENTITY_HASH_KEY",
      severity: "error",
      problem:
        "value does not look like 32 raw bytes, base64-encoded (44 characters, base64 padding included)",
    });
    expect(JSON.stringify(problems)).not.toContain(shortKey);
  });

  it("requires HOST_IDENTITY_HASH_KEY in preview and in production", () => {
    const env = wellFormedEnv();
    delete env.HOST_IDENTITY_HASH_KEY;

    for (const environment of ["preview", "production"] as const) {
      const problems = findDeployConfigProblems(env, environment);

      expect(problemFor(problems, "HOST_IDENTITY_HASH_KEY")).toEqual({
        key: "HOST_IDENTITY_HASH_KEY",
        severity: "error",
        problem: "not set",
      });
    }
  });

  describe.each([
    ["preview", "lombakita-preview", "lombakita-prod"],
    ["production", "lombakita-prod", "lombakita-preview"],
  ] as const)("R2_BUCKET in %s", (environment, ownBucket, otherBucket) => {
    const bucketProblem = (bucket: string) =>
      problemFor(
        findDeployConfigProblems({ ...wellFormedEnv(), R2_BUCKET: bucket }, environment),
        "R2_BUCKET",
      );

    it("accepts the bucket of this environment", () => {
      expect(bucketProblem(ownBucket)).toBeUndefined();
    });

    it.each([
      ["the bucket of the other environment", otherBucket],
      ["a well formed name of no environment", "lombakita-staging"],
      ["the bucket name with a suffix", `${ownBucket}-copy`],
    ])("refuses %s", (_label, bucket) => {
      const problem = bucketProblem(bucket);

      expect(problem?.severity).toBe("error");
      expect(problem?.problem).toContain("the bucket of its environment");
    });
  });

  // THE VALUE, NOT THE SHAPE. `https://example.com` is a flawless https origin, and as the base URL
  // it would point robots.txt, the sitemap entries and every canonical and Open Graph URL at someone
  // else's domain. So the exact value is asserted, and only in production.
  describe("APP_BASE_URL in production", () => {
    it.each([
      ["a plausible but unrelated domain", "https://example.com"],
      ["the deployment host rather than the apex", "https://lombakita.vercel.app"],
      ["a domain the platform does not own", "https://lombakita.co.id"],
      ["a neighbouring subdomain", "https://www.lombakita.com"],
      ["the canonical origin with two trailing slashes", `${CANONICAL_SITE_ORIGIN}//`],
      ["the canonical origin with three trailing slashes", `${CANONICAL_SITE_ORIGIN}///`],
    ])("refuses %s", (_label, value) => {
      const problem = problemFor(
        findDeployConfigProblems({ ...wellFormedEnv(), APP_BASE_URL: value }, "production"),
        "APP_BASE_URL",
      );

      expect(problem?.severity).toBe("error");
      expect(problem?.problem).toContain(CANONICAL_SITE_ORIGIN);
    });

    it("accepts the canonical origin", () => {
      expect(
        problemFor(
          findDeployConfigProblems(
            { ...wellFormedEnv(), APP_BASE_URL: CANONICAL_SITE_ORIGIN },
            "production",
          ),
          "APP_BASE_URL",
        ),
      ).toBeUndefined();
    });

    it("accepts the canonical origin with a trailing slash, which is the same address", () => {
      expect(
        problemFor(
          findDeployConfigProblems(
            { ...wellFormedEnv(), APP_BASE_URL: `${CANONICAL_SITE_ORIGIN}/` },
            "production",
          ),
          "APP_BASE_URL",
        ),
      ).toBeUndefined();
    });

    // A preview deployment is supposed to describe itself, so the equality rule must not reach it.
    it("still accepts a per-deployment origin in preview", () => {
      expect(
        problemFor(
          findDeployConfigProblems(
            { ...wellFormedEnv(), APP_BASE_URL: "https://lombakita-abc123.vercel.app" },
            "preview",
          ),
          "APP_BASE_URL",
        ),
      ).toBeUndefined();
    });

    it.each([
      ["a path", "https://lombakita-abc123.vercel.app/api/auth"],
      ["http", "http://lombakita-abc123.vercel.app"],
    ])("still refuses an origin with %s in preview", (_label, value) => {
      const problem = problemFor(
        findDeployConfigProblems({ ...wellFormedEnv(), APP_BASE_URL: value }, "preview"),
        "APP_BASE_URL",
      );

      expect(problem?.severity).toBe("error");
      expect(problem?.problem).toContain("does not look like");
    });
  });

  describe("NEXTAUTH_URL", () => {
    const signInAddressProblem = (value: string, environment: "preview" | "production") =>
      problemFor(
        findDeployConfigProblems({ ...wellFormedEnv(), NEXTAUTH_URL: value }, environment),
        "NEXTAUTH_URL",
      );

    it.each([
      ["the canonical origin", CANONICAL_SITE_ORIGIN],
      ["the canonical origin with a trailing slash", `${CANONICAL_SITE_ORIGIN}/`],
    ])("accepts %s in production", (_label, value) => {
      expect(signInAddressProblem(value, "production")).toBeUndefined();
    });

    it.each([
      ["a neighbouring subdomain", "https://www.lombakita.com"],
      ["the deployment host rather than the apex", "https://lombakita.vercel.app"],
      ["an address with a path", `${CANONICAL_SITE_ORIGIN}/api/auth`],
      ["the canonical host over http", "http://lombakita.com"],
      ["the canonical origin with two trailing slashes", `${CANONICAL_SITE_ORIGIN}//`],
      ["the canonical origin with three trailing slashes", `${CANONICAL_SITE_ORIGIN}///`],
    ])("refuses %s in production", (_label, value) => {
      const problem = signInAddressProblem(value, "production");

      expect(problem?.severity).toBe("error");
      expect(problem?.problem).toContain(CANONICAL_SITE_ORIGIN);
    });

    it.each([
      ["a per-deployment https origin", "https://lombakita-abc123.vercel.app"],
      ["the canonical origin", CANONICAL_SITE_ORIGIN],
      ["a quoted value", '"https://lombakita-abc123.vercel.app"'],
    ])("refuses %s in preview, where the value must be absent", (_label, value) => {
      expect(signInAddressProblem(value, "preview")).toEqual({
        key: "NEXTAUTH_URL",
        severity: "error",
        problem: "must be absent in preview",
      });
    });

    it.each(["preview", "production"] as const)("is no error when absent in %s", (environment) => {
      const env = wellFormedEnv();
      delete env.NEXTAUTH_URL;

      const problem = problemFor(findDeployConfigProblems(env, environment), "NEXTAUTH_URL");

      expect(problem?.severity).toBe("warning");
    });
  });

  // Pinned so a doc-only edit to the canonical address cannot silently move where production
  // points. Changing this is changing the site's address, and it should read like it.
  it("compares production against the stated company address", () => {
    expect(CANONICAL_SITE_ORIGIN).toBe("https://lombakita.com");
  });

  // A gate that inspects nothing passes everything. This pins the inspected set so a spec deleted
  // by accident fails here rather than silently narrowing the gate.
  it("inspects every key the deployed web runtime depends on", () => {
    expect(DEPLOY_ENV_KEY_SPECS.map((spec) => spec.key)).toEqual([
      "DATABASE_URL",
      "MIGRATION_DATABASE_URL",
      "AUTH_SECRET",
      "REDIS_URL",
      "MEILISEARCH_HOST",
      "MEILISEARCH_API_KEY",
      "R2_ENDPOINT",
      "R2_BUCKET",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
      "RESEND_API_KEY",
      "ANTHROPIC_API_KEY",
      "AUTH_EMAIL_FROM",
      "APP_BASE_URL",
      "AUTH_URL",
      "NEXTAUTH_URL",
      "NEXT_PUBLIC_APP_URL",
      "GOOGLE_CLIENT_ID",
      "GOOGLE_CLIENT_SECRET",
      "SENTRY_DSN",
      "NEXT_PUBLIC_SENTRY_DSN",
      "MFA_SECRET_ENCRYPTION_KEY",
      "HOST_IDENTITY_HASH_KEY",
    ]);
  });
});
