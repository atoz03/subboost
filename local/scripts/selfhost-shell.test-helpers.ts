import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const Database = createRequire(import.meta.url)("better-sqlite3");

export const publicRoot = path.resolve(__dirname, "../..");

/**
 * Defines `docker` for a sourced manager. The temporary containers that back up, verify and restore
 * the database run their script for real, with $APP_DATABASE as the file on the data volume. Every
 * call is written to $DOCKER_LOG, database scripts only by name. A test can define `docker_hook`,
 * which gets the logged call; the call fails when the hook does.
 */
export const FAKE_DOCKER = `
  docker_hook() { :; }
  run_in_app_image() {
    while [ "$1" != node ]; do shift; done
    shift
    (cd '${path.join(publicRoot, "local")}' && DATABASE_URL="file:$APP_DATABASE" '${process.execPath}' "$@")
  }
  docker() {
    local call="$*"
    case "$call" in
      info) return ;;
      *" app node -e "*) call="\${call%% app node -e *} app database-\${*: -1}" ;;
    esac
    printf '%s\\n' "$call" >> "$DOCKER_LOG"
    docker_hook "$call" || return
    case "$call" in
      *" run --rm --no-deps -T app database-"*) run_in_app_image "$@" ;;
      *" config --services") printf 'app\\ncron\\n' ;;
      *" config --format json") printf '{"services":{"app":{"ports":[{"target":3000,"published":"31000","protocol":"tcp"}]}}}\\n' ;;
      *" ps -q app") printf 'app-id\\n' ;;
      inspect*"{{.Image}}"*) printf 'sha256:old-image\\n' ;;
      inspect*) printf 'running\\n' ;;
    esac
  }
`;

/** Creates a database in WAL mode the way a stopped app container leaves it: `names` are only in the log. */
export function writeDatabaseLikeStoppedApp(file: string, names: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      "-e",
      `
        const db = new (require("better-sqlite3"))(process.argv[1]);
        db.pragma("journal_mode = WAL");
        db.exec("CREATE TABLE IF NOT EXISTS _prisma_migrations (id TEXT); CREATE TABLE IF NOT EXISTS item (name TEXT)");
        for (const name of process.argv.slice(2)) db.prepare("INSERT INTO item VALUES (?)").run(name);
        process.kill(process.pid, "SIGKILL");
      `,
      file,
      ...names,
    ],
    { cwd: path.join(publicRoot, "local"), encoding: "utf8" },
  );
  if (result.signal !== "SIGKILL") throw new Error(`Could not prepare ${file}: ${result.stderr}`);
}

export function readItems(file: string): string[] {
  const database = new Database(file, { readonly: true, fileMustExist: true });
  try {
    return database.prepare("SELECT name FROM item ORDER BY rowid").pluck().all();
  } finally {
    database.close();
  }
}
