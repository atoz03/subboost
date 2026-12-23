import path from "node:path";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { load } from "js-yaml";
import { describe, expect, it } from "vitest";
import { FAKE_DOCKER, publicRoot, readItems, writeDatabaseLikeStoppedApp } from "./selfhost-shell.test-helpers";

function shellTimeout(defaultMs: number): number {
  return process.platform === "win32" ? 120_000 : defaultMs;
}

function runUpdateScenario(options: { databaseUrl?: string; restoreFails?: boolean } = {}) {
  const home = mkdtempSync(path.join(tmpdir(), "subboost-update-"));
  try {
    const database = path.join(home, "subboost.db");
    const dockerLog = path.join(home, "docker.log");
    writeDatabaseLikeStoppedApp(database, ["before the update"]);
    mkdirSync(path.join(home, "release"));
    writeFileSync(dockerLog, "");
    writeFileSync(path.join(home, "docker-compose.yml"), "");
    writeFileSync(path.join(home, "release", "compose.yml"), "services:\n  app: {}\n  cron: {}\n");
    writeFileSync(path.join(home, "release", "manager"), "#!/usr/bin/env bash\nexit 0\n");
    writeFileSync(
      path.join(home, "release", "release.json"),
      JSON.stringify({ image: "new-image", composeUrl: "compose.yml", managerUrl: "manager" }),
    );
    writeFileSync(
      path.join(home, ".env"),
      [
        `SUBBOOST_RELEASE_URL=file://${home}/release/release.json`,
        "SUBBOOST_IMAGE=old-image",
        `DATABASE_URL=${options.databaseUrl ?? "file:/data/subboost.db"}`,
        "ENCRYPTION_KEY=key",
        "JWT_SECRET=jwt",
        "CRON_SECRET=cron",
        "APP_URL=http://127.0.0.1:31000",
        "SUBBOOST_PORT=31000",
        "",
      ].join("\n"),
    );
    const result = spawnSync("bash", ["-lc", "exec \"$BASH\" -s"], {
      cwd: publicRoot,
      encoding: "utf8",
      input: `
        set -Eeuo pipefail
        source local/scripts/subboost.sh
        sudo_do() { "$@"; }
        ${FAKE_DOCKER}
        docker_hook() {
          case "$1" in
            *"/candidate-compose.yml up -d --no-deps app")
              # The candidate migrates the database, but never becomes healthy.
              : > "$SUBBOOST_HOME/candidate-running"
              (cd '${path.join(publicRoot, "local")}' && '${process.execPath}' -e '
                const db = new (require("better-sqlite3"))(process.env.APP_DATABASE);
                db.exec("ALTER TABLE item ADD COLUMN candidate TEXT");
                db.prepare("INSERT INTO item (name) VALUES (?)").run("written by the candidate");
              ') ;;
            *"/old-compose.yml up -d app") rm -f "$SUBBOOST_HOME/candidate-running" ;;
            *" app database-restore") ${options.restoreFails ? "return 1" : ":"} ;;
          esac
        }
        curl() { [ ! -e "$SUBBOOST_HOME/candidate-running" ]; }
        update_cmd
      `,
      timeout: shellTimeout(30_000),
      env: {
        ...process.env,
        APP_DATABASE: database,
        DOCKER_LOG: dockerLog,
        LC_ALL: "C.UTF-8",
        SUBBOOST_BIN: path.join(home, "subboost"),
        SUBBOOST_DOCTOR_HEALTH_ATTEMPTS: "1",
        SUBBOOST_DOCTOR_HEALTH_INTERVAL_SECONDS: "0",
        SUBBOOST_HOME: home,
        SUBBOOST_SCRIPT_SOURCE_ONLY: "1",
        TMPDIR: home,
      },
    });
    const backups = readdirSync(home).includes("backups") ? readdirSync(path.join(home, "backups")) : [];
    return {
      ...result,
      backups: backups.map((name) => ({ name, items: readItems(path.join(home, "backups", name)) })),
      docker: readFileSync(dockerLog, "utf8"),
      items: readItems(database),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

describe("self-host update rollback lifecycle", () => {
  it("restores the previous database and image after candidate health failure", () => {
    const result = runUpdateScenario();
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    expect(result.stdout).toContain("Candidate update failed: candidate health check failed");
    expect(result.stdout).toContain("Previous version restored successfully.");
    expect(result.items).toEqual(["before the update"]);
    expect(result.backups).toEqual([
      { name: expect.stringMatching(/^update-rollback-\w+\.db$/), items: ["before the update"] },
    ]);
    expect(result.docker).toMatch(/^tag subboost-rollback:update-\d+ old-image$/m);
    expect(result.docker).toMatch(/\/old-compose\.yml run --rm --no-deps -T app database-restore\n.*\/old-compose\.yml up -d app$/m);
  }, shellTimeout(20_000));

  it("keeps writers stopped and preserves the backup when the database restore fails", () => {
    const result = runUpdateScenario({ restoreFails: true });
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    expect(result.stdout).toContain("Automatic rollback stopped: database restore failed");
    expect(result.stdout).toMatch(/Keep app and cron stopped\. Fix the cause, then run: subboost restore \S+\/backups\/update-rollback-\w+\.db/);
    expect(result.backups.map(({ items }) => items)).toEqual([["before the update"]]);
    expect(result.docker).toMatch(/\/old-compose\.yml stop cron app$/m);
    expect(result.docker).not.toMatch(/\/old-compose\.yml up -d app/);
  }, shellTimeout(20_000));

  it("refuses to update a PostgreSQL installation before touching Docker", () => {
    const result = runUpdateScenario({ databaseUrl: "postgresql://subboost:db-password@db:5432/subboost" });
    expect(result.status, result.error?.message ?? result.stderr).toBe(1);
    expect(result.stderr).toContain("cannot take over a PostgreSQL installation. Nothing was changed");
    expect(`${result.stdout}${result.stderr}`).not.toContain("db-password");
    expect(result.docker).toBe("");
  }, shellTimeout(20_000));

  it("never deletes a volume that existed before a failed installation", () => {
    const result = spawnSync("bash", ["-lc", "exec \"$BASH\" -s"], {
      cwd: publicRoot,
      encoding: "utf8",
      input: `
        set -Eeuo pipefail
        home="$(mktemp -d)"
        trap 'rm -rf "$home"' EXIT
        : > "$home/env"
        : > "$home/compose.yml"
        printf 'existing-volume\n' > "$home/volumes.before"
        export SUBBOOST_SCRIPT_SOURCE_ONLY=1 SUBBOOST_HOME="$home"
        source local/scripts/install.sh
        ENV_FILE="$home/env" COMPOSE_FILE="$home/compose.yml" DOCKER_RUNNER=docker
        docker() {
          case "$*" in
            "volume ls -q"*) printf 'existing-volume\nnew-volume\n' ;;
            "volume rm"*) printf 'removed=%s\n' "$3" >> "$home/removed" ;;
          esac
        }
        cleanup_failed_install "$home/volumes.before"
        cat "$home/removed"
      `,
      timeout: shellTimeout(30_000),
      env: { ...process.env, LC_ALL: "C.UTF-8" },
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("removed=new-volume");
    expect(result.stdout).not.toContain("removed=existing-volume");
  });

  it("persists a setup token and prints only the fragment bootstrap link", () => {
    const installer = readFileSync(path.join(publicRoot, "local/scripts/install.sh"), "utf8");
    expect(installer).toContain('ensure_env_value LOCAL_SETUP_TOKEN "$(random_hex 32)"');
    expect(installer).toContain('prepare_private_directory "$SUBBOOST_HOME"');
    expect(installer).toContain('prepare_private_directory "$SUBBOOST_HOME/backups"');
    expect(installer).toContain("/login#setup-token=$(env_value LOCAL_SETUP_TOKEN)");
    expect(installer).not.toContain("?setup-token=");
  });

  it("allows the legacy v2.6.0 environment through first-hop Compose interpolation", () => {
    // The v2.6.0 updater evaluates the candidate Compose file before the
    // candidate manager can add LOCAL_SETUP_TOKEN to an initialized .env.
    for (const file of ["local/docker-compose.yml", "local/docker-compose.image.yml"]) {
      const compose = readFileSync(path.join(publicRoot, file), "utf8");
      expect(compose).toContain("LOCAL_SETUP_TOKEN: ${LOCAL_SETUP_TOKEN:-}");
      expect(compose).not.toContain("LOCAL_SETUP_TOKEN: ${LOCAL_SETUP_TOKEN:?");
    }
  });

  it.each(["local/docker-compose.yml", "local/docker-compose.image.yml"])(
    "exits after a failed update so the restart policy applies, and otherwise waits for the next one (%s)",
    (file) => {
      const compose = load(readFileSync(path.join(publicRoot, file), "utf8")) as {
        services: { cron: { command: string[]; restart: string } };
      };
      expect(compose.services.cron.restart).toBe("unless-stopped");
      const runCron = (curlStatus: number) =>
        spawnSync("bash", ["-s"], {
          encoding: "utf8",
          input: `
            curl() { printf 'curl %s\\n' "$*"; return ${curlStatus}; }
            sleep() { printf 'sleep %s\\n' "$1"; [ "$1" != 360 ] || exit 0; }
            ${compose.services.cron.command.at(-1)!.replaceAll("$$", "$")}
          `,
          env: { ...process.env, CRON_SECRET: "cron-secret" },
        });

      const failed = runCron(22);
      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("sleep 30");
      const succeeded = runCron(0);
      expect(succeeded.status).toBe(0);
      expect(succeeded.stdout).toContain("sleep 360");
      expect(succeeded.stdout).toContain(
        "curl -fsS -X POST -H Authorization: Bearer cron-secret http://app:3000/api/cron/update-subscriptions",
      );
    },
  );
});
