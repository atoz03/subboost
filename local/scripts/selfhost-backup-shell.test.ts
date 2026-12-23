import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAKE_DOCKER, publicRoot, readItems, writeDatabaseLikeStoppedApp } from "./selfhost-shell.test-helpers";

const SHELL_TEST_TIMEOUT_MS = 30_000;

let home: string;
let database: string;
let dockerLog: string;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), "subboost-backup-"));
  database = path.join(home, "volume", "subboost.db");
  dockerLog = path.join(home, "docker.log");
  mkdirSync(path.dirname(database));
  writeFileSync(dockerLog, "");
  writeFileSync(path.join(home, "docker-compose.yml"), "");
  writeFileSync(path.join(home, ".env"), "DATABASE_URL=file:/data/subboost.db\nENCRYPTION_KEY=key\nSUBBOOST_PORT=31000\n");
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

function runManager(command: string, stubs = "") {
  return spawnSync("bash", ["-lc", 'exec "$BASH" -s'], {
    cwd: publicRoot,
    encoding: "utf8",
    timeout: SHELL_TEST_TIMEOUT_MS,
    env: {
      ...process.env,
      APP_DATABASE: database,
      DOCKER_LOG: dockerLog,
      LC_ALL: "C.UTF-8",
      SUBBOOST_DOCTOR_HEALTH_ATTEMPTS: "1",
      SUBBOOST_HOME: home,
      SUBBOOST_SCRIPT_SOURCE_ONLY: "1",
    },
    input: `
      set -Eeuo pipefail
      source local/scripts/subboost.sh
      sudo_do() { "$@"; }
      curl() { return 0; }
      ${FAKE_DOCKER}
      ${stubs}
      ${command}
    `,
  });
}

function backupFiles(prefix: string): string[] {
  const directory = path.join(home, "backups");
  if (!existsSync(directory)) return [];
  return readdirSync(directory)
    .filter((name) => name.startsWith(prefix))
    .map((name) => path.join(directory, name));
}

describe("self-host database backup", () => {
  it("includes data that is still only in the write-ahead log, together with the settings", () => {
    writeDatabaseLikeStoppedApp(database, ["first", "second"]);

    const result = runManager("backup_cmd");

    expect(result.status, result.stderr).toBe(0);
    const files = backupFiles("subboost-");
    expect(files.map((file) => path.extname(file)).sort()).toEqual([".db", ".env"]);
    const [backup] = files.filter((file) => file.endsWith(".db"));
    const [settings] = files.filter((file) => file.endsWith(".env"));
    expect(readItems(backup!)).toEqual(["first", "second"]);
    expect(readFileSync(settings!, "utf8")).toBe(readFileSync(path.join(home, ".env"), "utf8"));
    expect(result.stdout).toContain(`Restore it with: subboost restore ${backup}`);
    // The app keeps running, and its database is only read.
    expect(readFileSync(dockerLog, "utf8")).not.toMatch(/ stop | up /);
    expect(readItems(database)).toEqual(["first", "second"]);
  }, SHELL_TEST_TIMEOUT_MS);

  it.each([
    ["a failed write", 'sudo_do() { [ "$1" != tee ] || return 37; "$@"; }', "write=37"],
    ["a truncated copy", 'sudo_do() { if [ "$1" = tee ]; then head -c 6000 > "$2"; cat > /dev/null; else "$@"; fi; }', "verify=1"],
    ["an empty copy", 'sudo_do() { if [ "$1" = tee ]; then cat > /dev/null; else "$@"; fi; }', "verify=1"],
    ["an unreadable copy", 'sudo_do() { [ "$1" != cat ] || return 29; "$@"; }', "read=29"],
  ])("rejects %s and removes the partial file", (_name, stub, message) => {
    writeDatabaseLikeStoppedApp(database, ["first"]);

    const result = runManager('if create_verified_backup "$BACKUP_DIR/test.db"; then echo status=0; else echo status=1; fi', stub);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("status=1");
    expect(result.stdout).toContain(message);
    expect(backupFiles("test.db")).toEqual([]);
  }, SHELL_TEST_TIMEOUT_MS);

  it("fails when the data volume has no database", () => {
    const result = runManager("backup_cmd");

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Backup failed: snapshot=1");
    expect(backupFiles("subboost-")).toEqual([]);
    expect(existsSync(database)).toBe(false);
  }, SHELL_TEST_TIMEOUT_MS);
});

describe("self-host database restore", () => {
  function createBackup(names: string[]): string {
    const source = path.join(home, "source.db");
    writeDatabaseLikeStoppedApp(source, names);
    const backup = path.join(home, "chosen backup.db");
    const result = runManager(`APP_DATABASE='${source}'; create_verified_backup '${backup}'`);
    if (result.status !== 0) throw new Error(result.stderr);
    writeFileSync(dockerLog, "");
    return backup;
  }

  it("replaces newer data while app and cron are stopped, and keeps a copy of it", () => {
    const backup = createBackup(["kept"]);
    writeDatabaseLikeStoppedApp(database, ["kept", "newer"]);
    expect(existsSync(`${database}-wal`)).toBe(true);

    const result = runManager(`restore_cmd '${backup}'`);

    expect(result.status, result.stderr).toBe(0);
    expect(readItems(database)).toEqual(["kept"]);
    expect(backupFiles("before-restore-").map(readItems)).toEqual([["kept", "newer"]]);
    const calls = readFileSync(dockerLog, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.replace(/^.*docker-compose\.yml /, ""));
    expect(calls.slice(0, calls.indexOf("up -d --no-deps cron") + 1)).toEqual([
      "run --rm --no-deps -T app database-verify",
      "stop cron app",
      "run --rm --no-deps -T app database-backup",
      "run --rm --no-deps -T app database-verify",
      "run --rm --no-deps -T app database-restore",
      "up -d app",
      "up -d --no-deps cron",
    ]);
  }, SHELL_TEST_TIMEOUT_MS);

  it("replaces a damaged database that can no longer be backed up", () => {
    const backup = createBackup(["kept"]);
    writeFileSync(database, Buffer.alloc(8192, 7));

    const result = runManager(`restore_cmd '${backup}'`);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("The current database could not be saved first.");
    expect(readItems(database)).toEqual(["kept"]);
    expect(backupFiles("before-restore-")).toEqual([]);
  }, SHELL_TEST_TIMEOUT_MS);

  it.each([
    ["is missing", null],
    ["is not a database", "not a database"],
    ["is empty", ""],
  ])("changes nothing when the chosen file %s", (_name, content) => {
    writeDatabaseLikeStoppedApp(database, ["current"]);
    const chosen = path.join(home, "chosen.db");
    if (content !== null) writeFileSync(chosen, content);

    const result = runManager(`restore_cmd '${chosen}'`);

    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Not a usable SubBoost backup: ${chosen}. Nothing was changed.`);
    expect(readFileSync(dockerLog, "utf8")).not.toMatch(/ stop | up |database-restore/);
    expect(readItems(database)).toEqual(["current"]);
  }, SHELL_TEST_TIMEOUT_MS);

  it("keeps app and cron stopped when the database cannot be replaced", () => {
    const backup = createBackup(["kept"]);
    writeDatabaseLikeStoppedApp(database, ["current"]);

    const result = runManager(`restore_cmd '${backup}'`, "restore_database() { return 1; }");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("app and cron stay stopped");
    expect(readFileSync(dockerLog, "utf8")).toMatch(/ stop cron app$/m);
    expect(readFileSync(dockerLog, "utf8")).not.toMatch(/ up /);
    expect(readItems(database)).toEqual(["current"]);
  }, SHELL_TEST_TIMEOUT_MS);

  it("explains its usage without a file", () => {
    const result = runManager("restore_cmd");

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Usage: subboost restore <backup.db>");
    expect(readFileSync(dockerLog, "utf8")).toBe("");
  }, SHELL_TEST_TIMEOUT_MS);
});
