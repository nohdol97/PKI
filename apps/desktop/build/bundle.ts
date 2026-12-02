// The production build's bundler settings (V01-R20, V01-T15): rolldown, the bundler
// Vite 8 runs on, turns the shell's main and the backend's shell entry into one
// ESM file each for Node/Electron. This is the one bundler configuration besides
// the test runner's (lint `pki/gate-inputs` BUNDLER_CONFIGS): it writes the build
// kind (`import.meta.PKI_BUILD_KIND`, providers/src/build-kind.ts) as a string
// literal, and dead-code removal then drops the branches of other kinds — the
// development exception and the test build's pick (artifact.contents).
// Source-run modules are bundled as their production pairs (REPLACEMENTS), and a
// test-only module reached by the bundle fails the build (forbiddenReason), named
// by path, not only by the `*.test`/`*.e2e` file-name rule. A package under node_modules that is
// native code (a binding.gyp, a prebuilds/ folder or a .node file) fails the build too: it would
// otherwise be bundled without its binary and fall silently to whatever code is left (I05-R17).
import { rolldown, type InputOptions, type Plugin } from "rolldown";
import { existsSync, readdirSync } from "node:fs";
import { builtinModules } from "node:module";
import { join, relative, resolve, sep } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Loaded at run time from the app folder's node_modules (runtime-packages.ts): native code. */
export const EXTERNAL_PACKAGES = [
  "better-sqlite3-multiple-ciphers",
  "@huggingface/transformers",
] as const;

/** Warnings about how long the build took, not about what it produced: shown, never a failure. */
const DIAGNOSTIC_WARNINGS: ReadonlySet<string> = new Set(["PLUGIN_TIMINGS"]);

/**
 * The bundle's log handler: a warning is a build failure (an unresolved import or an eval must not
 * ship quietly), except a timing diagnostic, which a slow machine raises without the output changing.
 */
export function bundleLog(input: string): NonNullable<InputOptions["onLog"]> {
  return (level, log, handler) => {
    if (level === "warn" && !(log.code !== undefined && DIAGNOSTIC_WARNINGS.has(log.code))) {
      throw new Error(`bundle ${input}: ${log.message}`);
    }
    handler(level, log);
  };
}

/** Source-run module → the module bundled in its place (repository paths). */
export const REPLACEMENTS: Readonly<Record<string, string>> = {
  "apps/desktop/src/layout.ts": "apps/desktop/src/layout.production.ts",
  "backend/src/shell-options.ts": "backend/src/shell-options.production.ts",
};

/** Test-only or development-only code, refused by path (V02 spec "T10이 넘기는 것" 5). */
const FORBIDDEN_PREFIXES = [
  "packages/testkit/",
  "apps/desktop/e2e/",
  "apps/desktop/artifact/",
  // the normalizer's test workers, test host and time-bomb inputs (I02B-R25)
  "packages/document-normalize/src/testing/",
];
// named as well as caught by the patterns below (V02 spec "T10이 넘기는 것" 5, T11 7):
// the seed and the test-build doubles and shell entry, the swapped configuration's
// doubles and preload (V01 spec "T17이 넘기는 것" 3), and the development entry
const FORBIDDEN_FILES = [
  "backend/src/v02-seed.e2e.ts",
  "backend/src/v02-double.e2e.ts",
  "backend/src/v02-double.hook.e2e.ts",
  "backend/src/v02-shell.e2e.ts",
  "backend/src/swap-double.e2e.ts",
  "backend/src/swap-double.hook.e2e.ts",
  "apps/desktop/e2e/double-main.ts",
  "backend/src/dev.ts",
  // the test-build-only job kind and the kill tests' backend entry (I03-R24)
  "backend/src/test-effect.ts",
  "backend/src/job-kill.child.ts",
  // the ledger crash test's child, killed after it wrote a ledger line and before COMMIT (I04-R17)
  "backend/src/ledger-kill.child.ts",
];
const TEST_FILE = /\.(test|e2e|setup|test-support|slow)\.[cm]?[jt]sx?$/;
/** Any `e2e/` folder: E2E code and its helpers, whatever their file names. */
const E2E_FOLDER = /(^|\/)e2e\//;
/** Reached through the composition root's static import; must not survive tree-shaking. */
export const DROPPED_MODULES = ["backend/src/adapters/fixture-connector.ts"] as const;

/** Strings only the development exception's code has (execution-gate.ts). */
export const DEVELOPMENT_EXCEPTION_MARKERS = [
  "unverified-ack-required",
  "unverified-background",
  "unverified-not-synthetic",
  "unverified-malicious",
] as const;
/** What only the test build's pick has (execution-gate.ts, and its forwarding in composition.ts). */
export const TEST_PICK_MARKERS = ["testBuildDecision", "testBuild"] as const;

const repoPath = (id: string) => relative(REPO_ROOT, id).split(sep).join("/");

/** Why the production build refuses the module at `id` (an absolute path); undefined if it does not. */
export function forbiddenReason(id: string): string | undefined {
  const path = repoPath(id);
  if (path.startsWith("..") || path.includes("node_modules/")) return undefined;
  if (FORBIDDEN_PREFIXES.some((p) => path.startsWith(p)) || FORBIDDEN_FILES.includes(path)) {
    return `${path} is a test-only module`;
  }
  if (TEST_FILE.test(path)) return `${path} is a test-only module (file name)`;
  if (E2E_FOLDER.test(path)) return `${path} is a test-only module (e2e folder)`;
  if (Object.hasOwn(REPLACEMENTS, path)) return `${path} is a test-only module (source runs)`;
  return undefined;
}

/** The package a file under node_modules belongs to: its folder and name (`name` or `@scope/name`). */
function installedPackage(id: string): { dir: string; name: string } | undefined {
  const parts = id.split(sep);
  const at = parts.lastIndexOf("node_modules");
  if (at < 0) return undefined;
  const length = parts[at + 1]?.startsWith("@") ? 2 : 1;
  const names = parts.slice(at + 1, at + 1 + length);
  if (names.length < length) return undefined;
  return { dir: parts.slice(0, at + 1 + length).join(sep), name: names.join("/") };
}

/** A `.node` file anywhere in the package's own folder (a nested node_modules is another package). */
function holdsNodeFile(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((entry) =>
    entry.isDirectory()
      ? entry.name !== "node_modules" && holdsNodeFile(join(dir, entry.name))
      : entry.name.endsWith(".node"),
  );
}

const nativeChecked = new Map<string, boolean>();
/**
 * Why the build refuses the installed module at `id` (an absolute path): its package is native code.
 * The packages the build copies into the app folder (EXTERNAL_PACKAGES) never get here: they stay external.
 */
export function nativeReason(id: string): string | undefined {
  const pkg = installedPackage(id);
  if (pkg === undefined) return undefined;
  let native = nativeChecked.get(pkg.dir);
  if (native === undefined) {
    native =
      existsSync(join(pkg.dir, "binding.gyp")) ||
      existsSync(join(pkg.dir, "prebuilds")) ||
      holdsNodeFile(pkg.dir);
    nativeChecked.set(pkg.dir, native);
  }
  return native
    ? `${pkg.name} is a native module (binding.gyp, prebuilds/ or a .node file)`
    : undefined;
}

function productionModules(allowTestOnly: readonly string[]): Plugin {
  return {
    name: "pki-production-modules",
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external) return resolved;
      const pair = REPLACEMENTS[repoPath(resolved.id)];
      if (pair !== undefined) return resolve(REPO_ROOT, pair);
      const why =
        (allowTestOnly.includes(repoPath(resolved.id))
          ? undefined
          : forbiddenReason(resolved.id)) ?? nativeReason(resolved.id);
      if (why !== undefined) this.error(why);
      return resolved;
    },
  };
}

export interface BundleOptions {
  /** Entry, absolute or relative to the repository root. */
  input: string;
  outFile: string;
  /** Written as `import.meta.PKI_BUILD_KIND`; undefined writes nothing (as without a bundler). */
  buildKind: string | undefined;
  /**
   * Repository paths of test-only modules this one bundle may reach (the test app of an artifact test,
   * e.g. a stand-in backend entry); the production build passes none. Only these exact paths are
   * exempt: the rest of the refusals stand.
   */
  allowTestOnly?: readonly string[];
}

/** Bundles `input` into `outFile`; returns the repository modules the bundle kept. */
export async function bundle(options: BundleOptions): Promise<{ modules: string[] }> {
  const input = resolve(REPO_ROOT, options.input);
  const entryPair = REPLACEMENTS[repoPath(input)];
  const build = await rolldown({
    input: entryPair === undefined ? input : resolve(REPO_ROOT, entryPair),
    platform: "node",
    cwd: REPO_ROOT,
    external: [
      "electron",
      ...builtinModules,
      /^node:/,
      ...EXTERNAL_PACKAGES.map((name) => new RegExp(`^${name}(/|$)`)),
    ],
    transform:
      options.buildKind === undefined
        ? {}
        : { define: { "import.meta.PKI_BUILD_KIND": JSON.stringify(options.buildKind) } },
    plugins: [productionModules(options.allowTestOnly ?? [])],
    onLog: bundleLog(options.input),
  });
  try {
    const { output } = await build.write({
      file: options.outFile,
      format: "esm",
      minify: "dce-only",
      comments: false,
      codeSplitting: false,
    });
    const modules = output.flatMap((chunk) =>
      chunk.type === "chunk"
        ? Object.entries(chunk.modules)
            .filter(([, m]) => m.renderedLength > 0)
            .map(([id]) => repoPath(id))
            .filter((p) => !p.startsWith("..") && !p.includes("node_modules/"))
        : [],
    );
    const dropped = modules.filter((m) => (DROPPED_MODULES as readonly string[]).includes(m));
    if (dropped.length > 0) {
      throw new Error(`bundle ${options.input} kept ${dropped.join(", ")}`);
    }
    return { modules: modules.sort() };
  } finally {
    await build.close();
  }
}
