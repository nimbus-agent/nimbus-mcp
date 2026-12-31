// The checks on the built bundle. Plain Node, so one script serves every OS and both workflows.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * An absolute path in a published bundle is never correct. Running the bundle cannot catch one,
 * because a baked-in path still resolves on the machine that built it. The sibling client package
 * shipped exactly that in 0.7.0: a module-scope `fileURLToPath(import.meta.url)` was frozen to
 * `/home/runner/work/...`, so every consumer threw ERR_INVALID_FILE_URL_PATH while CI stayed green.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function embeddedFileUrls(source) {
  return source.match(/file:\/\/\/[\w\-./:@%+]*/g) ?? [];
}

/**
 * The environment with every input resolution reads pointed at an empty directory under `iso`.
 * "This runner has no `nimbus`" is not assumed: the day any step installs the CLI, the check would
 * silently move to the found branch.
 *
 *   * NIMBUS_BIN is removed.
 *   * PATH is searched before the candidate directories, so it must be emptied too.
 *   * HOME, USERPROFILE, LOCALAPPDATA, SCOOP and SCOOP_GLOBAL are roots of candidate directories.
 *     SCOOP_GLOBAL must be set, not only unset: unset, it falls back to %ProgramData%\scoop, which
 *     nothing else here moves.
 *
 * The absolute POSIX candidates (`/usr/local/bin` and the like) are constants that nothing can
 * redirect, so on Linux and macOS the check still assumes there is no `nimbus` in them.
 *
 * @param {Record<string, string | undefined>} env
 * @param {string} iso
 * @returns {Record<string, string | undefined>}
 */
export function isolatedEnv(env, iso) {
  const redirected = {
    PATH: join(iso, "bin"),
    HOME: join(iso, "home"),
    USERPROFILE: join(iso, "home"),
    LOCALAPPDATA: join(iso, "lad"),
    SCOOP: join(iso, "scoop"),
    SCOOP_GLOBAL: join(iso, "scoop-global"),
  };
  // Windows names are case-insensitive (`Path`), so a copy must drop every spelling.
  const dropped = new Set(["NIMBUS_BIN", ...Object.keys(redirected)]);
  const kept = Object.entries(env).filter(([name]) => !dropped.has(name.toUpperCase()));
  return { ...Object.fromEntries(kept), ...redirected };
}

/**
 * The launcher is a bin with no exports to import, so the end-to-end check is that the built entry
 * runs and takes the not-found branch: exit 1 with the explanation, not a stack trace or a hang.
 *
 * @param {string} bundle
 * @param {string} nodeBin An absolute path: the child has no usable PATH.
 * @param {number} timeoutMs A found `nimbus` starts a server that may wait on stdio for ever.
 * @returns {{ failures: string[], log: string }}
 */
function checkNotFoundBranch(bundle, nodeBin, timeoutMs) {
  const iso = mkdtempSync(join(tmpdir(), "nimbus-mcp-smoke-"));
  try {
    const env = isolatedEnv(process.env, iso);
    for (const dir of ["home", "lad", "bin", "scoop", "scoop-global"]) mkdirSync(join(iso, dir));
    const run = spawnSync(nodeBin, [bundle], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
    const code = run.status ?? run.error?.message ?? run.signal;
    const failures = [];
    if (run.status !== 1) {
      failures.push(`expected exit 1 when no nimbus binary is resolvable, got ${code}`);
    } else if (!out.includes("Could not find the Nimbus CLI")) {
      failures.push(`expected the not-found explanation, got: ${out}`);
    }
    return { failures, log: `exit=${code}\n${out}` };
  } finally {
    rmSync(iso, { recursive: true, force: true });
  }
}

/**
 * @param {string} bundle
 * @param {string} nodeBin
 * @param {number} timeoutMs
 */
function checkFoundBranch(bundle, nodeBin, timeoutMs) {
  const iso = mkdtempSync(join(tmpdir(), "nimbus-mcp-found-"));
  try {
    // Node itself is an executable on every target OS. In this directory its first argument
    // selects our script: no real Nimbus install, shebang or Windows shell wrapper is needed.
    writeFileSync(
      join(iso, "mcp-server"),
      'process.stdout.write("FAKE-NIMBUS " + JSON.stringify(process.argv.slice(2))); process.exitCode = 7;',
    );
    const env = { ...isolatedEnv(process.env, iso), NIMBUS_BIN: nodeBin };
    const run = spawnSync(nodeBin, [resolve(bundle)], {
      cwd: iso,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    const code = run.status ?? run.error?.message ?? run.signal;
    const out = run.stdout ?? "";
    const failures = [];
    if (run.status !== 7) {
      failures.push(`expected exit 7 from the fake Nimbus CLI, got ${code}`);
    }
    if (out !== 'FAKE-NIMBUS ["--stdio"]') {
      failures.push(`expected mcp-server --stdio from the fake CLI on stdout, got: ${out}`);
    }
    return { failures, log: `exit=${code}\n${out}${run.stderr ?? ""}` };
  } finally {
    rmSync(iso, { recursive: true, force: true });
  }
}

/**
 * @param {string} bundle
 * @param {{ nodeBin?: string, timeoutMs?: number }} [options]
 * @returns {{ failures: string[], log: string }}
 */
export function checkBundle(bundle, { nodeBin = process.execPath, timeoutMs = 60_000 } = {}) {
  const missing = checkNotFoundBranch(bundle, nodeBin, timeoutMs);
  const found = checkFoundBranch(bundle, nodeBin, timeoutMs);
  const failures = [...missing.failures, ...found.failures];
  const hit = embeddedFileUrls(readFileSync(bundle, "utf8"))[0];
  if (hit !== undefined) {
    failures.push(
      `${bundle} embeds an absolute build-machine file:// URL: ${hit} -- something reached ` +
        "import.meta.url at module scope and the bundler froze this machine path into the artifact.",
    );
  }
  return { failures, log: `not found: ${missing.log}\nfound: ${found.log}` };
}
