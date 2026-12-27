/*
 * Throwaway databases for probes that measure a destructive guard.
 *
 * Both reset-path probe suites need the same thing: a real database, named whatever the guard under
 * test is supposed to refuse, that exists for one measurement and is destroyed afterwards whatever
 * happens. Written out twice they drift, and the half that drifts is the teardown — which is the
 * half that leaves a database called `lombakita_production` on someone's machine.
 *
 * Requires a role that may CREATE DATABASE. CI's single `postgres` role is a superuser; a local
 * machine needs `ALTER ROLE <migration role> CREATEDB` once.
 */
import { spawnSync } from "node:child_process";

import postgres from "postgres";

import { isLoopbackUrl, parseDatabaseHost } from "../../lib/loopback-host.mjs";

/** The marker whose survival IS the measurement in the database-side probes. */
export const MARKER_TABLE = "reset_probe_marker";

/**
 * Every database this harness is allowed to create and destroy, named in one place.
 *
 * DERIVED, NOT RESTATED. The probe suites read these keys instead of writing the names as literals,
 * so a suite cannot reach a database the guard below has never heard of, and adding a probe means
 * adding its throwaway here rather than discovering later that the allow-list lags the suites.
 * Same construction as `PROTECTED_DATABASE_NAMES` deriving from `CANONICAL_DATABASE_NAME`.
 */
export const PROBE_DATABASES = Object.freeze({
  /** A protected name, so the reset guard's identity layer is the thing that has to refuse. */
  protectedTarget: "lombakita_production",
  /**
   * The name `protectedTarget` is migrated under, before it is renamed onto the protected one.
   *
   * A suite that needs a protected LABEL has to arrive at it without holding it while the migrator
   * runs, because the migrator refuses any database whose SERVER-reported name is canonical however
   * the caller is configured. Named on `unprotectedTarget`'s pattern, and neither protected nor
   * canonical itself, so the migrator's own layers have nothing to say about it.
   */
  protectedMigrateStaging: "lombakita_protected_staging",
  /** A name nothing protects, so the environment layer is the only thing that can refuse. */
  unprotectedTarget: "lombakita_disposable",
  /** Neither protected nor listed as disposable, so only the guard's allow list can refuse it. */
  unlistedTarget: "lombakita_unlisted",
  /** Reached through a non-loopback address, so the host layer is the only thing that can refuse. */
  hostProbeTarget: "lombakita_hostprobe",
  /** Watched by the harness probes to see whether this guard let it be dropped. */
  harnessWitness: "lombakita_loopback_witness",
  /** Carries a fixture whose copy claims a price its row does not have, with the check intact. */
  priceClaimPremise: "lombakita_priceclaim_premise",
  /** The same fixture, with the check deleted: the run must be free to write the lie. */
  priceClaimRemoved: "lombakita_priceclaim_removed",
  /** The same fixture, with the check moved above the write it checks: it must pass vacuously. */
  priceClaimMoved: "lombakita_priceclaim_moved",
  /** Migrated and empty, so the harness preconditions find none of the opt-in lanes. */
  preconditionUnseeded: "lombakita_precondition_unseeded",
});

const PROBE_DATABASE_NAMES = Object.freeze(Object.values(PROBE_DATABASES));

/**
 * The throwaways whose own NAME is one a deployed environment answers to.
 *
 * The migrator refuses a database whose SERVER-reported name is canonical, at every environment, and
 * that refusal is correct — so a suite that needs the guard's identity layer to be the thing that
 * refuses cannot hold the protected name while it migrates. It migrates `protectedMigrateStaging`
 * and renames onto the protected name afterwards, through `renameProbeDatabase`.
 */
export const PROTECTED_NAME_DATABASES = Object.freeze([PROBE_DATABASES.protectedTarget]);

export const baseDatabaseUrl = () => {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

  if (!url) {
    throw new Error(
      "these probes destroy and rebuild real databases, so DATABASE_URL (or " +
        "MIGRATION_DATABASE_URL) must point at a local Postgres before they can measure anything",
    );
  }

  return url;
};

/** The same connection string, aimed at a different database on the same server. */
export const withDatabase = (url, databaseName) => {
  const parsed = new URL(url);
  parsed.pathname = `/${databaseName}`;

  return parsed.toString();
};

/**
 * Refuses a name that is not a bare identifier.
 *
 * These names are literals in the probe files rather than input, but they are interpolated into DDL
 * that cannot be parameterised, and a helper that could be talked into running arbitrary DDL is not
 * one to leave lying in a repository.
 */
const assertPlainIdentifier = (name) => {
  if (!/^[a-z][a-z0-9_]*$/.test(name)) {
    throw new Error(`refusing to interpolate ${JSON.stringify(name)} into DDL`);
  }
};

/**
 * Refuses to destroy anything that is not one of this harness's own throwaways on this machine.
 *
 * THIS GUARD EXISTS BECAUSE THE HARNESS WAS THE MOST DANGEROUS CODE IN THE STEP. It issues
 * `DROP DATABASE ... WITH (FORCE)`, which terminates live sessions first, against a name that is
 * deliberately `lombakita_production` (the reset guard's identity layer can only be the thing that
 * refuses if the target carries a protected name). It read `MIGRATION_DATABASE_URL ?? DATABASE_URL`
 * and asked nothing else. A shell with a staging `MIGRATION_DATABASE_URL` exported, which is how
 * `verify:schema-drift` and `connectors:status:live` are run, was one command away from a forced
 * drop against that server. The reset path it exists to prove safe was guarded three ways; this was
 * guarded none.
 *
 * TWO REFUSALS, and they do different jobs. The allow-list is the stronger: a loopback check alone
 * still permits the harness to be aimed at a real database that happens to be reachable on
 * localhost, which is exactly what an `ssh -L 5432:prod:5432` tunnel produces. The host check
 * catches the case the allow-list cannot see, a throwaway NAME on a server that is not this one.
 *
 * `assertPlainIdentifier` is not a third layer. It refuses DDL injection and accepts
 * `lombakita_production`, `postgres` and `template1` quite happily, which is correct for what it is
 * and useless as an identity check.
 *
 * Deliberately a separate statement the callers make rather than something threaded through
 * `baseDatabaseUrl`'s return value: this is a guard that must be shown refusing BEFORE the drop,
 * and a guard whose relocation cannot be expressed cannot be probed for ordering.
 */
const assertProbeTargetIsDisposable = (databaseName) => {
  assertPlainIdentifier(databaseName);

  if (!PROBE_DATABASE_NAMES.includes(databaseName)) {
    throw new Error(
      `refusing to destroy "${databaseName}": this harness may only create and drop its own ` +
        `throwaways (${PROBE_DATABASE_NAMES.join(", ")}). Add it to PROBE_DATABASES if a probe ` +
        "genuinely needs it.",
    );
  }

  const url = baseDatabaseUrl();

  if (!isLoopbackUrl(url)) {
    throw new Error(
      `refusing to destroy "${databaseName}" on "${parseDatabaseHost(url) ?? "<unparseable>"}": ` +
        "these probes drop databases outright, so they run against loopback and nothing else. " +
        "Unset MIGRATION_DATABASE_URL and DATABASE_URL, or point them at your own Postgres.",
    );
  }
};

export const onDatabase = async (databaseName, work) => {
  const sql = postgres(withDatabase(baseDatabaseUrl(), databaseName), { max: 1, prepare: false });

  try {
    return await work(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
};

/**
 * A database that exists only for one probe, carrying one table whose survival is the verdict.
 *
 * `with (force)` terminates any connection still holding the database open, so a previous
 * interrupted probe cannot leave a name that can never be reused.
 */
export const createProbeDatabase = async (databaseName) => {
  assertProbeTargetIsDisposable(databaseName);

  await onDatabase("postgres", async (sql) => {
    await sql.unsafe(`drop database if exists ${databaseName} with (force)`);
    await sql.unsafe(`create database ${databaseName}`);
  });

  await onDatabase(databaseName, async (sql) => {
    await sql.unsafe(`create table ${MARKER_TABLE} (id integer)`);
  });
};

export const dropProbeDatabase = async (databaseName) => {
  assertProbeTargetIsDisposable(databaseName);

  await onDatabase("postgres", async (sql) => {
    await sql.unsafe(`drop database if exists ${databaseName} with (force)`);
  });
};

/**
 * Renames one of this harness's throwaways onto another of its own names.
 *
 * `ALTER DATABASE ... RENAME TO` refuses while any other session holds the source open, and the
 * migration that runs before this is a child process rather than a connection this file owns: a run
 * that was interrupted mid-migration can leave a backend behind, and the rename would then fail for
 * a reason that reads as a probe defect. Terminating the source's backends first makes the rename
 * depend on the database being free rather than on it happening to be free.
 *
 * Both names go through `assertProbeTargetIsDisposable`, so this cannot be pointed at anything the
 * harness has not already declared it may create and drop.
 */
export const renameProbeDatabase = async (from, to) => {
  assertProbeTargetIsDisposable(from);
  assertProbeTargetIsDisposable(to);

  await onDatabase("postgres", async (sql) => {
    await sql.unsafe(
      "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()",
      [from],
    );
    await sql.unsafe(`alter database ${from} rename to ${to}`);
  });
};

/**
 * Applies the migrations to a throwaway, so a probe's subject has tables to write into.
 *
 * EVERY THROWAWAY BELOW IS MIGRATED UNDER THE GUARD'S DEFAULT ENVIRONMENT, which a probe cannot
 * confederate its way around: local refuses a non-loopback host and refuses any database whose
 * SERVER-reported name is one of `CANONICAL_DATABASE_NAME`'s. The throwaways are all loopback, and
 * every migration here runs against a name the migrator has nothing to refuse — `protectedTarget`
 * deliberately carries a canonical name, so a suite that needs it migrates `protectedMigrateStaging`
 * instead and renames onto the protected name once the migration has succeeded, through
 * `renameProbeDatabase`. The protected name is therefore what the subject under test reads from the
 * SERVER, and never the name the migrator was handed.
 *
 * The managed path is not reachable from here and is not meant to be: preview and production both
 * require the server's own database name typed as `--confirm`, which is exactly the value a probe
 * has no honest way to supply. What is under test in these suites is the identity check a seed makes
 * before writing, not the migrator's.
 *
 * Lives here rather than in the suite that needed it first: a second suite needs the same
 * migration now, and a second copy is the half of a pair that drifts (Rule 37).
 */
export const migrateProbeDatabase = (childUrl) => {
  const result = spawnSync("npm", ["run", "db:migrate:guarded"], {
    encoding: "utf8",
    env: { ...process.env, MIGRATION_DATABASE_URL: childUrl, DATABASE_URL: childUrl },
  });

  if (result.status !== 0) {
    throw new Error(
      "could not migrate the throwaway, so the probe would have had nothing to write into and " +
        `its post-state would prove nothing:\n${(result.stdout ?? "") + (result.stderr ?? "")}`.slice(
          -1200,
        ),
    );
  }
};

export const markerSurvives = async (databaseName) =>
  onDatabase(databaseName, async (sql) => {
    const [row] = await sql`select to_regclass(${`public.${MARKER_TABLE}`}) is not null as present`;

    return row.present === true;
  });
