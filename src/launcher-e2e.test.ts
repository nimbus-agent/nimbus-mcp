import { afterAll, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * End-to-end tests for `src/index.ts` — the bin entry itself, run as a real child process.
 *
 * `index.ts` is `sonar.coverage.exclusions`-exempt because it is a shebang entry whose work
 * happens at module scope, so these do not move a coverage number. They exist because it is the
 * WIRE between two well-tested halves (`resolveNimbusBinary`/`explain` and `childExitCode`) and
 * nothing here exercised it: a test on each end proves the ends, never the wire. The three things
 * that can only break here are (1) the argv handed to the CLI, (2) `stdio: "inherit"`, without
 * which the MCP client talks to a server it cannot hear, and (3) which stream a diagnostic goes
 * to — stdout is the JSON-RPC channel, so one stray line on it is a protocol violation.
 *
 * `scripts/check-bundle.mjs` covers the not-found branch against the BUILT bundle; that branch is
 * deliberately not repeated here, because making it hermetic means neutralising every candidate
 * directory, and four of them are hard-coded absolute paths that no env var can point elsewhere:
 * `/usr/local/bin` on both POSIX platforms, `/usr/bin` and `/home/linuxbrew/.linuxbrew/bin` on
 * linux, and `/opt/homebrew/bin` on darwin. (`~/.local/bin` and `~/.linuxbrew/bin` follow `HOME`
 * and would be redirectable; it is the absolute ones that make a hermetic not-found impossible.)
 */

const LAUNCHER = join(import.meta.dir, "index.ts");
const IS_WINDOWS = process.platform === "win32";

/**
 * Generous: this spawns bun, which then spawns a second process, on a shared CI runner — and on
 * Windows the double is compiled first (`fakeNimbus`).
 */
const E2E_TIMEOUT_MS = 30_000;

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "nimbus-mcp-e2e-"));
  tempDirs.push(dir);
  return dir;
}

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Runs `argv` to completion with no stdin, capturing the two output streams SEPARATELY — for the
 * launcher the split is half of what these tests assert, so a combined `2>&1` capture would
 * defeat them.
 */
async function runCaptured(
  argv: string[],
  options: { readonly cwd: string; readonly env?: Record<string, string | undefined> },
): Promise<CapturedRun> {
  const proc = Bun.spawn(argv, { ...options, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

/**
 * A stand-in for the real CLI: it reports the argv it was handed on stdout and exits with a
 * known status. The launcher spawns the resolved path with no shell, so the double must be a
 * file the runtime will start directly: a `#!/bin/sh` script with the execute bit on POSIX,
 * where `execve` honours the shebang, and a real executable image on Windows.
 *
 * The Windows double used to be a `.cmd`. Windows runs one only by implicitly starting
 * `cmd.exe`, which re-parses the arguments by its own rules, so Node refuses to spawn a
 * `.cmd`/`.bat` without `shell: true` (`spawn EINVAL`, its CVE-2024-27980 fix), and Bun does too
 * from 1.4. The `.cmd` therefore passed here under Bun 1.3 while the very same launcher, run under
 * Node the way users run it, could not start it. It is now the same two lines built with
 * `bun build --compile`, the way the monorepo builds the real CLI (`packages/cli`'s `build`
 * script). (The launcher neither knows nor cares that this one is a test double.)
 */
async function fakeNimbus(exitCode: number): Promise<string> {
  const dir = tempDir();
  if (!IS_WINDOWS) {
    const path = join(dir, "nimbus");
    writeFileSync(path, `#!/bin/sh\necho "FAKE-NIMBUS $*"\nexit ${exitCode}\n`);
    chmodSync(path, 0o755);
    return path;
  }
  const source = join(dir, "fake-nimbus.ts");
  const path = join(dir, "nimbus.exe");
  // `exitCode`, not `process.exit()`: exiting on the next line could drop the piped write.
  writeFileSync(
    source,
    `process.stdout.write(["FAKE-NIMBUS", ...process.argv.slice(2)].join(" ") + "\\n");\n` +
      `process.exitCode = ${exitCode};\n`,
  );
  const build = await runCaptured(
    [process.execPath, "build", "--compile", source, "--outfile", path],
    { cwd: dir },
  );
  if (build.code !== 0) {
    throw new Error(`bun build --compile exited ${build.code}:\n${build.stdout}${build.stderr}`);
  }
  return path;
}

/** A file that exists — so resolution succeeds — but that the OS refuses to execute. */
function unusableNimbus(): string {
  const path = join(tempDir(), IS_WINDOWS ? "nimbus.exe" : "nimbus");
  // No execute bit on POSIX (EACCES); on Windows a file named `.exe` that is not a valid
  // executable image is the `spawn UNKNOWN` case `index.ts`'s try/catch documents.
  writeFileSync(path, "not an executable image\n");
  return path;
}

/**
 * Runs the bin entry with `NIMBUS_BIN` pointed at `nimbusBin`. The override short-circuits
 * `CANDIDATE_DIRS` entirely, which is what keeps these independent of whether the machine running
 * them has Nimbus installed.
 */
function runLauncher(nimbusBin: string, args: string[] = []): Promise<CapturedRun> {
  return runCaptured([process.execPath, LAUNCHER, ...args], {
    cwd: tmpdir(),
    env: { ...process.env, NIMBUS_BIN: nimbusBin },
  });
}

test(
  "the resolved binary is run as `mcp-server --stdio`, with the client's streams inherited",
  async () => {
    const { code, stdout, stderr } = await runLauncher(await fakeNimbus(0));
    // The child wrote this to ITS stdout. Seeing it here is what proves `stdio: "inherit"`:
    // a launcher that piped instead would leave this empty, and the MCP client would sit
    // waiting on a server whose handshake never arrives.
    expect(stdout).toContain("FAKE-NIMBUS");
    expect(stdout).toContain("mcp-server --stdio");
    expect(stderr).toBe("");
    expect(code).toBe(0);
  },
  E2E_TIMEOUT_MS,
);

test(
  "the launcher's own arguments follow `--stdio`, so `--agent <name>` reaches the server",
  async () => {
    const { code, stdout } = await runLauncher(await fakeNimbus(0), ["--agent", "claude-desktop"]);
    expect(stdout.trim()).toBe("FAKE-NIMBUS mcp-server --stdio --agent claude-desktop");
    expect(code).toBe(0);
  },
  E2E_TIMEOUT_MS,
);

test(
  "the child's exit status is the launcher's exit status",
  async () => {
    // 7 rather than 1: it cannot be confused with the launcher's own failure exit, so this
    // fails if the wiring ever collapses to a hardcoded code.
    const { code } = await runLauncher(await fakeNimbus(7));
    expect(code).toBe(7);
  },
  E2E_TIMEOUT_MS,
);

test(
  "an unusable NIMBUS_BIN is reported on stderr, never on stdout",
  async () => {
    const missing = join(tempDir(), "nimbus-that-is-not-there");
    const { code, stdout, stderr } = await runLauncher(missing);
    expect(code).toBe(1);
    expect(stderr).toContain(missing);
    expect(stderr).toContain("https://nimbus-agent.dev/user-guide/install/");
    // stdout is the MCP JSON-RPC channel. A diagnostic here is a protocol violation, not a
    // cosmetic slip: the client parses the first thing it reads as a frame.
    expect(stdout).toBe("");
  },
  E2E_TIMEOUT_MS,
);

test(
  "a file that exists but will not execute produces a message, not a stack trace",
  async () => {
    const { code, stdout, stderr } = await runLauncher(unusableNimbus());
    expect(code).toBe(1);
    expect(stderr).toContain("Failed to start the Nimbus MCP server:");
    // A raw stack frame means the throw escaped both the try/catch and the `error` listener —
    // exactly the "user gets a Node stack trace instead of the fix" outcome they exist to stop.
    expect(stderr).not.toContain("\n    at ");
    expect(stdout).toBe("");
  },
  E2E_TIMEOUT_MS,
);

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitUntil(condition: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + E2E_TIMEOUT_MS / 3;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting until ${what}`);
    await Bun.sleep(20);
  }
}

/**
 * A stand-in server that runs until it is stopped. `exec` keeps the script's pid, so the pid in
 * the file is the one the launcher signals. Written beside the target and renamed: a file that
 * exists is then complete.
 */
function longRunningNimbus(body: string): { readonly path: string; readonly pidFile: string } {
  const dir = tempDir();
  const path = join(dir, "nimbus");
  const pidFile = join(dir, "pid");
  writeFileSync(path, `#!/bin/sh\n${body.replaceAll("PIDFILE", pidFile)}\n`);
  chmodSync(path, 0o755);
  return { path, pidFile };
}

/** Signals the launcher's pid alone: a whole process group would hide a signal not passed on. */
async function signalLauncher(
  server: { readonly path: string; readonly pidFile: string },
  signal: NodeJS.Signals,
): Promise<{ code: number; childRunning: boolean; stdout: string }> {
  const launcher = Bun.spawn([process.execPath, LAUNCHER], {
    cwd: tmpdir(),
    env: { ...process.env, NIMBUS_BIN: server.path },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  let childPid = 0;
  try {
    await waitUntil(() => existsSync(server.pidFile), "the server has started");
    childPid = Number(readFileSync(server.pidFile, "utf8").trim());
    expect(isRunning(childPid)).toBe(true);
    process.kill(launcher.pid, signal);
    const code = await launcher.exited;
    const childRunning = isRunning(childPid);
    // Only now: a server left behind would hold this pipe open.
    if (childRunning) process.kill(childPid, "SIGKILL");
    return { code, childRunning, stdout: await new Response(launcher.stdout).text() };
  } finally {
    launcher.kill("SIGKILL");
    if (childPid > 0 && isRunning(childPid)) process.kill(childPid, "SIGKILL");
  }
}

// Windows has no POSIX signals: `kill` there ends a process at once, whatever it listens for.
for (const [signal, status] of [
  ["SIGTERM", 143],
  ["SIGINT", 130],
  ["SIGHUP", 129],
] as const) {
  test.skipIf(IS_WINDOWS)(
    `${signal} to the launcher ends the server too, and the exit status says how`,
    async () => {
      const server = longRunningNimbus(
        'echo $$ > "PIDFILE.tmp" && mv "PIDFILE.tmp" "PIDFILE"\nexec sleep 60',
      );
      const { code, childRunning, stdout } = await signalLauncher(server, signal);
      expect(childRunning).toBe(false);
      expect(code).toBe(status);
      expect(stdout).toBe("");
    },
    E2E_TIMEOUT_MS,
  );
}

test.skipIf(IS_WINDOWS)(
  "a server that closes down cleanly on the signal gives the launcher its own status",
  async () => {
    const server = longRunningNimbus(
      `trap 'kill $!; exit 5' TERM\nsleep 60 &\necho $$ > "PIDFILE.tmp" && mv "PIDFILE.tmp" "PIDFILE"\nwait`,
    );
    const { code, childRunning } = await signalLauncher(server, "SIGTERM");
    expect(childRunning).toBe(false);
    expect(code).toBe(5);
  },
  E2E_TIMEOUT_MS,
);
