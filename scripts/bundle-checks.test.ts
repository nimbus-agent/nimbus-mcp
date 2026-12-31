import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkBundle, embeddedFileUrls, isolatedEnv } from "./bundle-checks.mjs";

/**
 * These small stand-ins run under Node, the runtime that executes the published bundle.
 * The workflows run check-bundle.mjs against dist/index.js itself.
 */

const ENTRY = join(import.meta.dir, "check-bundle.mjs");
const SPAWN_TIMEOUT_MS = 30_000;
function nodeExecutable(): string {
  const path = Bun.which("node");
  if (!path) throw new Error("bundle checks require Node");
  return path;
}
const nodeBin = nodeExecutable();

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function bundle(source: string): string {
  const dir = mkdtempSync(join(tmpdir(), "nimbus-mcp-bundle-"));
  tempDirs.push(dir);
  const path = join(dir, "index.js");
  writeFileSync(path, source);
  return path;
}

const NOT_FOUND = `process.stderr.write("Could not find the Nimbus CLI."); process.exit(1);`;

function standIn({
  missing = NOT_FOUND,
  args = ["mcp-server", "--stdio"],
  status = "run.status",
} = {}) {
  return `
    if (!process.env.NIMBUS_BIN) { ${missing} }
    else {
      const run = require("node:child_process").spawnSync(process.env.NIMBUS_BIN, ${JSON.stringify(args)}, {stdio: "inherit"});
      process.exitCode = ${status};
    }`;
}

function failuresOf(source: string): string[] {
  return checkBundle(bundle(source), { nodeBin }).failures;
}

test(
  "a bundle that reports the missing CLI and forwards arguments and status from a found CLI passes",
  () => {
    expect(failuresOf(standIn())).toEqual([]);
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "a launcher that drops --stdio fails the found check, even though its exit code is correct",
  () => {
    const failures = failuresOf(standIn({ args: ["mcp-server"] }));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("mcp-server --stdio");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "a launcher that drops the child exit code fails even when it passes the right arguments",
  () => {
    const failures = failuresOf(standIn({ status: "0" }));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("expected exit 7");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "an embedded build-machine file URL fails, even when the bundle runs",
  () => {
    const failures = failuresOf(`const u = "file:///home/runner/work/x/index.ts";\n${standIn()}`);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("file:///home/runner/work/x/index.ts");
  },
  SPAWN_TIMEOUT_MS,
);

test("the file URL search finds a Windows drive path too", () => {
  expect(embeddedFileUrls('x = "file:///D:/a/repo/src/index.ts"')).toEqual([
    "file:///D:/a/repo/src/index.ts",
  ]);
  expect(embeddedFileUrls('x = "https://nimbus-agent.dev/"')).toEqual([]);
});

test(
  "a launcher that resolves a binary and exits 0 fails",
  () => {
    const failures = failuresOf(standIn({ missing: "process.exit(0);" }));
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("expected exit 1");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "exit 1 without the not-found explanation fails",
  () => {
    const failures = failuresOf(
      standIn({ missing: `process.stderr.write("boom"); process.exit(1);` }),
    );
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("not-found explanation");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "a launcher that never exits fails instead of hanging the job",
  () => {
    const run = checkBundle(bundle(standIn({ missing: "setInterval(() => {}, 1000);" })), {
      nodeBin,
      timeoutMs: 1_000,
    });
    expect(run.failures).toHaveLength(1);
    expect(run.failures[0]).toContain("expected exit 1");
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "a launcher that hangs after resolving a binary also times out",
  () => {
    const source = `if (process.env.NIMBUS_BIN) { setInterval(() => {}, 1000); } else { ${NOT_FOUND} }`;
    const run = checkBundle(bundle(source), { nodeBin, timeoutMs: 1_000 });
    expect(run.failures.some((failure) => failure.includes("expected exit 7"))).toBe(true);
  },
  SPAWN_TIMEOUT_MS,
);

test("every input resolution reads is redirected, whatever the case of its name", () => {
  const env = isolatedEnv(
    { nimbus_bin: "a", Path: "b", UserProfile: "c", ProgramData: "d", KEEP: "e" },
    "iso",
  );
  expect(env).toEqual({
    ProgramData: "d",
    KEEP: "e",
    PATH: join("iso", "bin"),
    HOME: join("iso", "home"),
    USERPROFILE: join("iso", "home"),
    LOCALAPPDATA: join("iso", "lad"),
    SCOOP: join("iso", "scoop"),
    SCOOP_GLOBAL: join("iso", "scoop-global"),
  });
});

test(
  "the script exits non-zero under Node when a check fails",
  async () => {
    const proc = Bun.spawn(["node", ENTRY, bundle("process.exit(0);")], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(stderr).toContain("::error::expected exit 1");
    expect(code).toBe(1);
  },
  SPAWN_TIMEOUT_MS,
);

test(
  "the script refuses to run under Bun, which users do not run the launcher with",
  async () => {
    expect(existsSync(ENTRY)).toBe(true);
    const proc = Bun.spawn([process.execPath, ENTRY, bundle(NOT_FOUND)], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stderr, code] = await Promise.all([new Response(proc.stderr).text(), proc.exited]);
    expect(stderr).toContain("run this with node");
    expect(code).toBe(1);
  },
  SPAWN_TIMEOUT_MS,
);
