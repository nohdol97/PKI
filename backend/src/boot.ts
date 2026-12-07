// Starts the backend on a data directory: the canonical DB, the Connectors, the
// Providers, the Broker, the job runner and the API server with the product's
// adapters and egress controls (composition.ts). Closing the server stops the
// runner too, after the job it is running closes, then waits for the notices to
// the KnowledgeEngine and VectorIndex already queued; before anything runs, the
// start-up comparison rebuilds a projection that missed a change (V02-R13). Shared by the two entries that differ only in how they
// hand over the session and where secrets come from: dev.ts (stdout, environment)
// and shell.ts (the Electron shell's parent channel for both).
import type {
  DatabaseKeySource,
  EmbeddingProvider,
  KnowledgeEngine,
  LLMProvider,
  LocalNormalizerPort,
  LoginSettings,
  SecretSource,
  VectorIndex,
} from "@pki/contracts";
import type { HostSpawner } from "@pki/document-normalize";
import type { Projections } from "@pki/knowledge-engine";
import { JSONL_IMPORT_KIND } from "@pki/connector-sdk";
import { BUILD_KIND, errorClass, log, type ScopeGrading } from "@pki/providers";
import {
  withDatabaseKey,
  type DerivativeRegistry,
  type ScryptCost,
  type SqlDriver,
} from "@pki/storage";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  CANONICAL_DB_FILE,
  openCanonicalDb,
  openSqlFile,
  productAdapters,
  sqlEngine,
  productServedVectorIndex,
  VECTORS_DIR,
  productCalls,
  productConnectors,
  productEgress,
  productEngine,
  productEntries,
  productUserDecisions,
  productImporter,
  productInstanceImporter,
  productProjectionPorts,
  embedderSpace,
  productProjections,
  productProviders,
  productRegistry,
  productRunner,
  productLocalFiles,
  productVisibleEngine,
  sweepCliRuns,
  cliRunsRoot,
  withJsonlFilePorts,
  withLocalFilesPorts,
  type ConnectorSet,
} from "./composition.ts";
import { tryLockInstance } from "./instance-lock.ts";
import { createReadGate } from "./read-gate.ts";
import { revealPathOf } from "./local-reveal.ts";
import { readLocalFilesSettings, type ApprovalTickets } from "./local-locations.ts";
import { createBackupApi } from "./backup-api.ts";
import { systemClock } from "./clock.ts";
import { encryptPlaintextProfile } from "./database-migration.ts";
import { unlockDatabase } from "./database-unlock.ts";
import { applyConfiguredScopes, bindConnectorScopes } from "./connector-scopes.ts";
import { assertBoundAdaptersRegistered } from "./derivative-coverage.ts";
import {
  createConnectorManager,
  type ConnectorManager,
  type ConnectorRebuild,
  type ConnectorRecheck,
} from "./connectors.ts";
import {
  CONNECTOR_SYNC_KIND,
  releaseOnReady,
  startCollectorUpkeep,
  SYNC_PERIOD,
} from "./connector-sync-job.ts";
import { releaseOnPolicyChange, startHeldReevaluation } from "./held-release.ts";
import {
  LOCAL_FILES_INSTANCE_ID,
  requestInsightInterpretations,
  requestWikiBuild,
  requestWikiSummaries,
  EXTRACT_JOB_KIND,
  NOTIFY_JOB_KIND,
  REFLECT_JOB_KIND,
} from "@pki/storage";
import { reclaimAtStart, takeBackendLock, type BackendLock } from "./backend-lock.ts";
import { createJobActions } from "./job-actions.ts";
import type { JobRunner, RunnerTestBuild } from "./job-runner.ts";
import { needsRebuild, reapplyAtStart } from "./ledger-boot.ts";
import {
  createLocalFilesDriver,
  nodeTimers,
  nodeWatch,
  type LocalFilesDriver,
} from "./local-files-driver.ts";
import {
  createJsonlFileHooks,
  disableOrphanJsonlFileSchedules,
  jsonlFileInstances,
} from "./jsonl-file-instances.ts";
import { checkProjectionMarkers, type ProjectionPorts } from "./projection-jobs.ts";
import { ensureReflectionSchedules } from "./reflection-schedules.ts";
import { createNotifyOutbox, type NotifyChannel, type NotifyOutbox } from "./notify-outbox.ts";
import { ensureNotifySchedules, wakeNotifyScan } from "./notify-schedules.ts";
import { createScheduler, type Scheduler } from "./scheduler.ts";
import {
  adoptUnfinishedRestore,
  applyPendingRestore,
  finishRestore,
  rollbackRestore,
  type RestoreRun,
} from "./restore-boot.ts";
import { productScopePolicy } from "./scope-policy.ts";
import { startServer, type RunningServer } from "./server.ts";
import { syncOwnerGroupDirectory } from "./owner-groups-api.ts";
import { publicSite, resolveSiteRegistration, type SiteRegistration } from "./site-registration.ts";

export interface BootOptions {
  /** Holds the canonical DB. */
  dataDir: string;
  /** The base set; default productConnectors(). Source runs add the test Connector (fixtureConnectors). */
  connectors?: ConnectorSet | undefined;
  /**
   * What a deployment fork plugs in (I05-R1, R6): merged onto the base set, its mapping and policy used
   * as well. Default `publicSite`, nothing. A registration that touches a public kind or instance stops
   * the start (`SiteRegistrationInvalidError`) before the canonical DB is opened.
   */
  site?: SiteRegistration | undefined;
  /** Where the database key comes from (DBE-R4); absent only in development and test builds (DBE-D6). */
  databaseKey?: DatabaseKeySource | undefined;
  /**
   * Only `dev.ts` passes it (the browser development entry, no shell and no OS key): the key check then takes the
   * development rules, so a profile without encrypted data starts plain (DBE-D6). Every other entry omits it, and
   * a bundled build starts as production (`entries.swap.test.ts` holds that).
   */
  developmentEntry?: boolean | undefined;
  /** Fresh per run, handed over in-process by the entry. */
  token: string;
  allowedOrigins: readonly string[];
  /** 0 (default) picks a free port. */
  port?: number;
  /** Where Providers read their secrets just before a call; the backend keeps none. */
  secrets: SecretSource;
  /** Replaces the composition point's KnowledgeEngine (tests: engine.restart keeps one across starts). */
  engine?: KnowledgeEngine;
  /** Replaces the composition point's VectorIndex (tests). */
  vectorIndex?: VectorIndex;
  /**
   * Binds the real vector index (`<dataDir>/vectors`) and its write path: documents are embedded into it by a
   * `projection-rebuild` job and by each new version. Default off (H01C3-R11): the empty index stays bound, the
   * `vector` strategy stays off, and a `vectors` folder left by an earlier run is removed at the start.
   */
  vectorIndexing?: boolean;
  /** The test build's job lease, poll and test kinds (job-runner.ts); ignored by any other build. */
  testBuild?: { jobs?: RunnerTestBuild };
  /**
   * Replace the composition point's Providers and embedder (tests: adapter-swap,
   * V01-R17). The entries never pass them; everything else stays the product's.
   */
  providers?: readonly LLMProvider[];
  embedder?: EmbeddingProvider | null;
  /**
   * Replaces the product's ports for the runner's `projection-remove` and `projection-rebuild`
   * handlers (tests: a projection double). Default the registered kinds over the bound engine and
   * vector index (composition.ts productProjectionPorts).
   */
  projectionPorts?: ProjectionPorts;
  /**
   * Replaces the product's registry (tests: a registry that differs from the default shows which
   * paths receive it). Honoured in a test build only, like `testBuild`: a production build always
   * runs the registry the composition point builds, whatever a caller passes.
   */
  registry?: DerivativeRegistry;
  /** The mapping scope -> class for the Broker (I01-R15); honoured in a test build only, like `registry`. */
  scopeGrading?: ScopeGrading;
  /** A lower scrypt cost for the backup files the API makes (H01-D5); honoured in a test build only. */
  backupScrypt?: ScryptCost;
  /**
   * The scope policy by name (I04-R14, I05-R15, S21), for a source run: none gives the registration's
   * policy (else the public default), `default` the public default, `site` the registration's policy, which
   * stops the start with `배포처 후속` before anything is opened when none is registered. The production
   * build passes no name. The desktop shell passes it as the backend's `--scope-policy` switch (from
   * its own `PKI_SCOPE_POLICY`), the development entry reads `PKI_SCOPE_POLICY` (scope-policy.ts scopePolicyFromEnv).
   */
  scopePolicy?: string | undefined;
  /**
   * The `local-files` connector's outside (I02B-R4, R22, R37). `shellHost` is the spawner the Electron
   * shell's channel gives the normalizer host (shell-main.ts); `underElectron` overrides the process's own
   * answer (tests); `excluded` are more folders no location may be or lie in (the shell's user-data folder);
   * `normalizer` replaces the isolated normalizer, in a test build only.
   */
  localFiles?: {
    shellHost?: HostSpawner;
    underElectron?: boolean;
    excluded?: readonly string[];
    normalizer?: LocalNormalizerPort;
    /** Browser development (dev.ts) only: a typed path is approved as in a test build (I02B-R37). */
    typedPaths?: boolean;
  };
  /**
   * The Electron shell's side of the OS notification (P02-R8): the backend posts one count-only message
   * through it. None (browser development, tests) ends the OS channel as `unavailable`; the feed is untouched.
   */
  notifyChannel?: NotifyChannel;
}

export interface BootedBackend {
  server: RunningServer;
  db: SqlDriver;
  /** The Providers the Broker may call (productProviders). */
  providers: readonly LLMProvider[];
  /** The KnowledgeEngine as the backend holds it: wrapped by the registry (I04-R13). */
  engine: KnowledgeEngine;
  /** Tests wait on these: the notices queued, the jobs runnable. */
  projections: Pick<Projections, "drain">;
  runner: Pick<JobRunner, "wake">;
  /** The Connector manager (tests read the instances and ask for a rebuild; the API's notice route is T04's). */
  connectors: ConnectorManager & ConnectorRebuild & ConnectorRecheck;
  /** The periods' check, started at boot (I03-R22); I03-T09 adds the default periods through it. */
  scheduler: Scheduler;
  /** The one-time tickets the shell registers a picked path under (I02B-R37). */
  tickets: ApprovalTickets;
  /** The OS channel of the notifications: the shell's answer goes to `acknowledge` (P02-R8). */
  notifyOutbox: NotifyOutbox;
  /** The file path of a local source for the shell's "show in folder": undefined unless the read gate shows the version (I02F-R2). */
  revealPath(sourceVersionId: number): string | undefined;
  /** The interactive login of an instance, for the shell's login window only; undefined when it has none (I06S-R3). */
  loginOf(connectorId: string): LoginSettings | undefined;
  /** The OS woke from sleep: check the periods now and wake the runner, not at the next 30-second check (H02A-R11). */
  resumed(): void;
}

export function bootBackend(options: BootOptions): Promise<BootedBackend> {
  const holder: { restore?: RestoreRun } = {};
  const started = startBackend(options, holder);
  // H01-R13: a start that fails between the swap and the finish commit puts the previous database back. A side
  // reaction of the same promise, not a wrapper around it: the caller sees the start's own timing and error
  started.catch(() => {
    const { restore } = holder;
    if (!restore?.applied || restore.finished) return;
    try {
      rollbackRestore(restore);
    } catch (error) {
      log("restore-rollback-failed", { error: errorClass(error) });
    }
  });
  // P7F-R1: a failed start frees the backend lock it took
  started.catch(() => locks.get(holder)?.close());
  return started;
}

/** The backend lock of each start, by its holder: freed on close and on a failed start (P7F-R1). */
const locks = new WeakMap<object, BackendLock>();

async function startBackend(
  options: BootOptions,
  holder: { restore?: RestoreRun },
): Promise<BootedBackend> {
  const site = options.site ?? publicSite;
  // the policy before any file is opened: a name that is not implemented stops the start (I04-H2 ①)
  const policy = productScopePolicy(options.scopePolicy, site.scopePolicy);
  // the registration is checked and merged before the canonical DB or the ledger is touched: one that
  // reaches for a public kind or instance stops the start here (I05-R9, R12)
  const { instances, kinds } = resolveSiteRegistration(
    site,
    options.connectors ?? productConnectors(),
  );
  // DBE-R6: the key first, before any other thing is done to the data folder: a refused start leaves it as it was
  const unlocked = await unlockDatabase({
    dataDir: options.dataDir,
    keys: options.databaseKey,
    build: options.developmentEntry ? "development" : BUILD_KIND,
  });
  // every database file of this start (canonical, vector index) opens with the key; plain only where unlock said so
  const open =
    unlocked.key === "plaintext" ? openSqlFile : withDatabaseKey(openSqlFile, unlocked.key);
  // DBE-R13: a plain file of a previous version is made encrypted first, so what the restore and the open see is one
  // format; a restore a previous version left pending is applied after this, never before it
  if (unlocked.key !== "plaintext") {
    encryptPlaintextProfile({ dataDir: options.dataDir, key: unlocked.key, engine: sqlEngine });
  }
  // H01-R11: a staged restore is swapped in before the database is opened
  const restore = (holder.restore = applyPendingRestore(options.dataDir, open));
  const db = openCanonicalDb(options.dataDir, open);
  try {
    // RLD-R3: a restored database whose finish never ran is finished now, or the start stops (before the vectors go)
    adoptUnfinishedRestore(db, restore);
  } catch (error) {
    db.close();
    throw error;
  }
  restore.db = db;
  // the instances' configured scopes follow the registration's value before anything is graded (I01-R15);
  // one table, handed to every place that copies it (I07-R2). It never stops the start: what is bad is unknown
  const { scopes, state, configured, rejected } = bindConnectorScopes(site.connectorScopes);
  applyConfiguredScopes(db, scopes);
  // exactly one fixed line per state, counts only, so a build that lost the value is told from one that has none (I07-R4)
  log(`connector-scopes-${state}`, { configured });
  if (rejected > 0) log("connector-scopes-rejected", { count: rejected });
  await sweepCliRuns(options.dataDir); // what a crashed backend's CLI runs left
  // one egress instance for the consent API, the Broker (T08) and the Providers (T11)
  const egress = productEgress(db);
  const providers =
    options.providers ??
    productProviders(db, options.secrets, egress, cliRunsRoot(options.dataDir));
  const bound = options.engine ?? productEngine();
  // derived data a deletion notice would not reach is not kept while the index is not bound (H01C3-R11), nor across an
  // applied restore: it swaps only the database, so the file's vectors and sequence marks are of the timeline before it
  if (!options.vectorIndexing || restore.applied)
    rmSync(join(options.dataDir, VECTORS_DIR), { recursive: true, force: true });
  const adapters = productAdapters(options.dataDir, {
    open,
    ...(options.vectorIndexing ? { vectorIndexing: true } : {}),
  });
  if (options.vectorIndex) adapters.vectorIndex = options.vectorIndex;
  if (options.embedder !== undefined) adapters.embedder = options.embedder;
  // the registry is built once, from the implementations bound; the backend holds the engine only as it wraps it (I04-R13).
  // The Broker grades a candidate by its lineage (I04-R16), so it takes the registry too
  const registry =
    BUILD_KIND === "test" && options.registry
      ? options.registry
      : productRegistry({ engine: bound, vectorIndex: adapters.vectorIndex, policy });
  try {
    // an adapter no registered kind covers would escape a deletion (I04-R3): refuse to start
    assertBoundAdaptersRegistered(registry, { engine: bound, vectorIndex: adapters.vectorIndex });
  } catch (error) {
    db.close();
    throw error;
  }
  const calls = productCalls(db, egress, {
    providers,
    registry,
    ...(options.scopeGrading ? { scopeGrading: options.scopeGrading } : {}),
    ...(site.scopeGrading ? { siteScopeGrading: site.scopeGrading } : {}),
  });
  const entries = productEntries(registry);
  const engine = productVisibleEngine(db, registry, bound);
  const projections = productProjections(
    db,
    { engine, ...adapters },
    { ...(options.vectorIndexing ? { vectorIndexing: true } : {}) },
  );
  const projectionPorts =
    options.projectionPorts ??
    productProjectionPorts(
      db,
      registry,
      { engine, vectorIndex: adapters.vectorIndex },
      projections,
    );
  // R17: the deletions the database has not seen (a restore, a kill before COMMIT) are applied
  // before the API opens and before anything runs; a line that fails stops the start here
  // an instance a line would register must be of a kind this build knows (a corrupt line cannot bind one to a bogus kind):
  // the merged kinds, a registered one included (I05-R12), and the import's
  const knownKinds = new Set([...Object.keys(kinds), JSONL_IMPORT_KIND]);
  const reapplied = reapplyAtStart(
    db,
    registry,
    systemClock.now(),
    (kind) => knownKinds.has(kind),
    scopes,
  );
  // H01-R12: the restore's finish, in one transaction, before the server or the runner exist
  if (restore.applied) {
    finishRestore(db, restore, {
      reapplied: reapplied.applied,
      embeddingSpace: embedderSpace(adapters.embedder),
      now: new Date(systemClock.now()),
    });
  }
  // P7F-R1, R2: the one backend of this folder has no live holder of a lease: what is `running` is a dead
  // backend's and is reclaimed now, before the runner exists. Without the lock nothing is taken
  const lock = takeBackendLock(options.dataDir);
  if (lock) {
    locks.set(holder, lock);
    reclaimAtStart(db, new Date(systemClock.now()));
  }
  // before anything changes the store: a notice missed by the last run is found here
  await projections.reconcile();
  // one clock for the runner and for the jobs imports and syncs register (I03 "시계")
  const clock = systemClock;
  // the manager wakes the runner and the runner's `connector-sync` handler calls the manager:
  // the handler reads it at each run; a run claimed before it is set (a wake can claim before
  // runner.start) is deferred by the handler, its attempt unspent
  const late: {
    manager?: ConnectorManager;
    scheduler?: Scheduler;
    driver?: LocalFilesDriver;
  } = {};
  // one sync of the `local-files` instance now: what an approval, a start and a watch signal register
  const registerLocalSync = () => {
    const scheduler = late.scheduler;
    if (!scheduler) return;
    const { schedule } = scheduler.ensureSchedule({
      kind: CONNECTOR_SYNC_KIND,
      target: LOCAL_FILES_INSTANCE_ID,
      period: SYNC_PERIOD,
    });
    scheduler.runNow(schedule.id);
    void runner.wake();
  };
  // the location API and the `local-files` ports (I02B-R4): an approval registers one sync now
  const localFiles = productLocalFiles(db, {
    dataDir: options.dataDir,
    clock,
    ...options.localFiles,
    entries,
    watching: (id) => late.driver?.watching(id) ?? false,
    changed: () => late.driver?.refresh(),
    // a revocation needs the instance lock: the running sync is asked to stop (it continues from its cursor)
    cancelSync: (instanceId) => {
      for (const row of db.all(
        "SELECT id FROM jobs WHERE kind = ? AND target = ? AND status = 'running'",
        [CONNECTOR_SYNC_KIND, instanceId],
      )) {
        actions.cancel(row.id as number);
      }
    },
    // the instances of approved JSONL file locations come and go with their approval (I02B-R41)
    jsonlFile: createJsonlFileHooks({
      db,
      manager: () => connectors,
      scheduler: () => late.scheduler,
      actions: () => actions,
      wake: () => void runner.wake(),
    }),
    // every location is walked from the start by the next sync (I02B-R13)
    // answered false when the instance lock is held; the probe, its release and the sync stay in one
    // synchronous block, because the manager takes the lock before its first await (I02F-R4)
    rescan: () => {
      const probe = tryLockInstance(db, LOCAL_FILES_INSTANCE_ID);
      if (!probe) return false;
      probe();
      void late.manager
        ?.sync(LOCAL_FILES_INSTANCE_ID, { rescan: true })
        .catch((error) => log("local-rescan-failed", { error: errorClass(error) }));
      return true;
    },
    onApproved: registerLocalSync,
  });
  const notifyOutbox = createNotifyOutbox({ db, registry, channel: options.notifyChannel ?? null });
  const runner = productRunner(db, calls.broker, {
    clock,
    // P02-R3, R8: a closed extraction or re-review wakes the scan; a closed notify job hands the waiting lines to the shell
    onJobClosed: (job, status) => {
      if (status !== "succeeded") return;
      if (job.kind === NOTIFY_JOB_KIND) {
        try {
          notifyOutbox.flush();
        } catch (error) {
          log("notify-flush-error", { error: errorClass(error) });
        }
      } else if (job.kind === EXTRACT_JOB_KIND || job.kind === REFLECT_JOB_KIND) {
        if (late.scheduler && wakeNotifyScan(late.scheduler)) void runner.wake();
      }
    },
    connectors: () => late.manager,
    policyFingerprint: calls.policyFingerprint,
    engine,
    projections,
    projectionPorts,
    registry,
    // folded away from any other build (V01-T15); the runner honours it in a test build only
    ...(BUILD_KIND === "test" && options.testBuild?.jobs
      ? { testBuild: options.testBuild.jobs }
      : {}),
  });
  const actions = createJobActions({ db, runner, clock });
  const connectors = await createConnectorManager(
    db,
    // the approved JSONL files' instances are made from their rows; a registration cannot name them (I02B-R51)
    [...instances, ...jsonlFileInstances(db)],
    withJsonlFilePorts(
      withLocalFilesPorts(kinds, () => localFiles.ports),
      () => localFiles.jsonlPorts,
    ),
    {
      runner,
      projections,
      clock,
      entries,
      scopes,
      secrets: options.secrets,
      onReady: releaseOnReady(db, runner),
    },
  );
  late.manager = connectors;
  // a removal the last run left unfinished or gave up on marks its projection: rebuilt now,
  // whatever the applied change sequence says (I03-R7); registered before the server serves a deletion or the runner starts
  checkProjectionMarkers(db, { phase: "start", now: clock.now() });
  // K01-R5: pages left behind by a stop (or by a version that had no Wiki) are built from the start
  requestWikiBuild(db);
  requestWikiSummaries(db); // K01-R12: with the setting on, pages without a summary of their content are asked for
  requestInsightInterpretations(db); // P01-R7: with the setting on, Insights not yet read at their content are asked for
  // the check at start and every 30 s (started below): due periods, and the run times a clock that
  // went back left in the future (I03-R22), with or without any period stored. Made before the
  // server, whose Activity API changes periods through it (I03-R23).
  const scheduler = createScheduler({
    db,
    clock,
    onRegistered: () => void runner.wake(),
    onError: (error) => log("scheduler-error", { error: errorClass(error) }),
  });
  late.scheduler = scheduler;
  disableOrphanJsonlFileSchedules(db, scheduler); // I02B-R53
  // I02B-R20: the restore pause, the revocation left half done, the first sync and the watchers, in this order
  const driver = createLocalFilesDriver({
    db,
    registerSync: registerLocalSync,
    revoke: localFiles.revoker,
    watch: nodeWatch,
    timers: nodeTimers,
    now: () => clock.now(),
    limits: () => readLocalFilesSettings(db).watch,
  });
  late.driver = driver;
  driver.start(needsRebuild(reapplied));
  const server = await startServer({
    token: options.token,
    allowedOrigins: options.allowedOrigins,
    port: options.port ?? 0,
    ...adapters,
    // the server reads the index with the stale mark and the embedding space laid over its status (H01C3-R8)
    vectorIndex: productServedVectorIndex(adapters, projections),
    connectors,
    db,
    dataDirectory: options.dataDir,
    databaseFile: join(options.dataDir, CANONICAL_DB_FILE),
    databaseKeyed: unlocked.key !== "plaintext",
    egress,
    secrets: options.secrets,
    calls,
    importer: productImporter(db, { runner, projections, clock, entries, connectors, scopes }),
    instanceImporter: productInstanceImporter(db, {
      runner,
      projections,
      clock,
      entries,
      connectors,
      scopes,
    }),
    entries,
    registry,
    ...(site.ownerGroups ? { ownerGroupDirectory: site.ownerGroups } : {}),
    localLocations: localFiles.locations,
    backup: createBackupApi({
      db,
      dataDir: options.dataDir,
      engine: sqlEngine,
      key: unlocked.key,
      vectorIndex: adapters.vectorIndex,
      tickets: localFiles.tickets,
      buildKind: options.localFiles?.typedPaths ? "development" : BUILD_KIND,
      ...(BUILD_KIND === "test" && options.backupScrypt ? { scrypt: options.backupScrypt } : {}),
    }),
    decisions: productUserDecisions(registry),
    // the held jobs were put back in the transaction that changed the condition (R16 ①)
    onRunConditionsChanged: () => void runner.wake(),
    jobs: {
      scheduler,
      actions,
      budgetUsage: calls.broker.budgetUsage,
      projectionNames: Object.keys(projectionPorts),
      wake: () => void runner.wake(),
    },
  });
  releaseOnPolicyChange(db, calls.policyFingerprint(), runner);
  runner.start();
  const reevaluation = startHeldReevaluation({
    db,
    broker: calls.broker,
    runner,
    onError: (error) => log("held-reevaluation-error", { error: errorClass(error) }),
  });
  // the default periods, the held collectors that are ready now, and the hourly recheck (I03-T09)
  ensureReflectionSchedules(scheduler); // K02-R2: the re-review's two periods
  ensureNotifySchedules(scheduler); // P02-R3: the notification job's three periods
  const collectors = startCollectorUpkeep({ db, manager: connectors, scheduler, runner });
  scheduler.start();
  // GRA-R7: the group directory is asked once after the start; the start does not wait and a failure does not stop it
  if (site.ownerGroups) {
    void syncOwnerGroupDirectory(db, site.ownerGroups, () =>
      new Date(clock.now()).toISOString(),
    ).catch((error) => log("owner-groups-directory-error", { error: errorClass(error) }));
  }
  const revealGate = createReadGate(db, registry);
  return {
    server: {
      ...server,
      close: async () => {
        driver.stop();
        reevaluation.stop();
        scheduler.stop();
        await collectors.stop();
        await server.close();
        await runner.stop();
        await projections.drain();
        await localFiles.close();
        (adapters.vectorIndex as { close?: () => void }).close?.();
        locks.get(holder)?.close();
      },
    },
    db,
    providers,
    engine,
    projections,
    runner,
    connectors,
    scheduler,
    tickets: localFiles.tickets,
    notifyOutbox,
    revealPath: (id) => revealPathOf(db, id, revealGate.sourceShown),
    loginOf: (id) => connectors.loginOf(id),
    resumed() {
      try {
        scheduler.check();
      } catch (error) {
        log("resume-check-error", { error: errorClass(error) });
      }
      void runner.wake();
    },
  };
}

/**
 * Backend shutdown (V01-T10): ends every Provider's running calls, CLI process trees
 * included, waiting at most `limitMs` so a stuck Provider cannot hold the exit.
 * A CLI runs in its own process group and would otherwise outlive the backend.
 */
export async function closeProviders(
  providers: readonly LLMProvider[],
  limitMs: number,
): Promise<void> {
  const closing = Promise.all(
    providers.map((p) =>
      Promise.resolve()
        .then(() => p.close?.())
        .catch(() => undefined),
    ),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([closing, new Promise((r) => (timer = setTimeout(r, limitMs)))]);
  clearTimeout(timer);
}
