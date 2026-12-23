import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const publicRoot = path.resolve(__dirname, "../..");
const upstream = "SubBoost/subboost";
const fork = "Example-Owner/subboost";
const databaseUrl = "postgresql://subboost:password@db.example:5432/subboost";

function runShell(script: string) {
  return spawnSync("bash", ["-lc", "exec \"$BASH\" -s"], {
    cwd: publicRoot,
    encoding: "utf8",
    timeout: 30_000,
    env: { ...process.env, LC_ALL: "C.UTF-8" },
    input: `
      set -Eeuo pipefail
      home="$(mktemp -d)"
      trap 'rm -rf "$home"' EXIT
      export TMPDIR="$home" SUBBOOST_SCRIPT_SOURCE_ONLY=1 SUBBOOST_HOME="$home"
      source local/scripts/subboost.sh
      load_maintenance_module
      ${script}
    `,
  });
}

function acceptedReleaseUrls(repository: string, urls: readonly string[]) {
  const result = runShell(`
    WEB_UPDATE_REPOSITORY="${repository}"
    while IFS= read -r url; do
      if official_web_update_asset "$url" release.json; then printf '%s\\n' "$url"; fi
    done <<'URLS'
${urls.join("\n")}
URLS
  `);
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.split("\n").filter(Boolean);
}

type ReleaseCheck = {
  repository?: string;
  releaseUrl?: string;
  composeUrl?: string;
  database?: "compose" | "external";
  dumpStatus?: number;
  hasRestore?: boolean;
};

function runReleaseCheck({
  repository = fork,
  releaseUrl = `https://github.com/${repository}/releases/latest/download/release.json`,
  composeUrl = `https://github.com/${repository}/releases/download/v9.8.7/docker-compose.image.yml`,
  database = "external",
  dumpStatus = 0,
  hasRestore = true,
}: ReleaseCheck) {
  return runShell(`
    WEB_UPDATE_REPOSITORY="${repository}"
    printf '%s\\n' "SUBBOOST_RELEASE_URL=${releaseUrl}" "SUBBOOST_COMPOSE_URL=${composeUrl}" \\
      "DATABASE_URL=${databaseUrl}" > "$ENV_FILE"
    printf 'services: {}\\n' > "$COMPOSE_FILE"
    download_to_temp() { printf 'download %s\\n' "$1"; cp "$COMPOSE_FILE" "$2"; }
    compose() {
      [ "$*" = "config --services" ] || return 99
      printf 'app\\ncron\\n'
      if [ "${database}" = "compose" ]; then printf 'db\\n'; fi
    }
    # The host running this test may have the real PostgreSQL client tools.
    command() {
      if [ "$*" = "-v pg_restore" ]; then [ "${hasRestore}" = "true" ]; else builtin command "$@"; fi
    }
    pg_dump() { printf 'pg_dump %s\\n' "$*" >&2; return ${dumpStatus}; }
    check_web_update_release
    printf 'accepted\\n'
  `);
}

describe("self-host web update release source", () => {
  it.each([upstream, fork])("follows only stable releases of %s", (repository) => {
    const accepted = [
      `https://github.com/${repository}/releases/latest/download/release.json`,
      `https://github.com/${repository.toLowerCase()}/releases/latest/download/release.json`,
      `https://github.com/${repository}/releases/download/v9.8.7/release.json`,
    ];
    const rejected = [
      `https://github.com/${repository === fork ? upstream : fork}/releases/latest/download/release.json`,
      `https://github.com/${repository}-copy/releases/latest/download/release.json`,
      `https://github.com/another/${repository}/releases/latest/download/release.json`,
      `https://github.com/${repository}/releases/download/dev/release.json`,
      `https://github.com/${repository}/releases/download/v9.8.7-rc.1/release.json`,
      `https://github.com/${repository}/releases/latest/download/another/release.json`,
      `https://github.com/${repository}/releases/latest/download/another.json`,
      `https://github.com/${repository}/releases/latest/download/release.json?raw=1`,
      `https://github.com/${repository}/releases/latest/download/release.json/another`,
      `https://github.com.example/${repository}/releases/latest/download/release.json`,
      `http://github.com/${repository}/releases/latest/download/release.json`,
      `/opt/subboost/release.json`,
    ];
    expect(acceptedReleaseUrls(repository, [...accepted, ...rejected])).toEqual(accepted);
  });

  it("names the expected repository when an installation still follows another one", () => {
    const result = runReleaseCheck({
      releaseUrl: `https://github.com/${upstream}/releases/latest/download/release.json`,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`Web updates require stable release assets from ${fork}.`);
    expect(result.stderr).toContain("Check SUBBOOST_RELEASE_URL and SUBBOOST_COMPOSE_URL");
    expect(result.stdout).not.toMatch(/download|accepted/);
  });
});

describe("self-host web update database check", () => {
  it("leaves the bundled database to the update itself", () => {
    const result = runReleaseCheck({ database: "compose", dumpStatus: 1, hasRestore: false });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("accepted");
    expect(result.stderr).not.toContain("pg_dump");
  });

  it("accepts an external database that the host can dump unattended", () => {
    const result = runReleaseCheck({});
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("accepted");
    expect(result.stderr).toContain(`pg_dump --no-password --schema-only --dbname=${databaseUrl}\n`);
  });

  it.each([
    ["pg_dump cannot read the database", { dumpStatus: 1 }],
    ["pg_dump is missing", { dumpStatus: 127 }],
    ["pg_restore is missing", { hasRestore: false }],
  ] satisfies [string, ReleaseCheck][])("refuses an external database when %s", (_reason, options) => {
    const result = runReleaseCheck(options);
    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("accepted");
    expect(result.stderr).toContain("Install pg_dump and pg_restore on this host");
  });
});
