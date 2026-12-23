# Loaded by subboost.sh in a source checkout, or embedded in the release manager.

backup_cmd() {
  load_env
  prepare_private_directory "$BACKUP_DIR"
  local stamp db_out env_out
  local -a db_backups env_backups
  local i backup_retention_count
  backup_retention_count="${SUBBOOST_BACKUP_RETENTION_COUNT:-$DEFAULT_BACKUP_RETENTION_COUNT}"
  if ! [[ "$backup_retention_count" =~ ^[0-9]+$ ]] || (( backup_retention_count < 1 )); then
    die "SUBBOOST_BACKUP_RETENTION_COUNT must be a positive integer"
  fi
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  db_out="$BACKUP_DIR/subboost-$stamp.db"
  env_out="$BACKUP_DIR/subboost-$stamp.env"
  create_verified_backup "$db_out"
  sudo_do install -m 600 "$ENV_FILE" "$env_out"

  shopt -s nullglob
  db_backups=("$BACKUP_DIR"/subboost-*.db)
  env_backups=("$BACKUP_DIR"/subboost-*.env)
  shopt -u nullglob

  if ((${#db_backups[@]} > 0)); then sudo_do chmod 600 "${db_backups[@]}"; fi
  if ((${#env_backups[@]} > 0)); then sudo_do chmod 600 "${env_backups[@]}"; fi

  for ((i = 0; i < ${#db_backups[@]} - backup_retention_count; i++)); do
    sudo_do rm -f -- "${db_backups[$i]}"
  done
  for ((i = 0; i < ${#env_backups[@]} - backup_retention_count; i++)); do
    sudo_do rm -f -- "${env_backups[$i]}"
  done
  say "Backup written:"
  say "  $db_out"
  say "  $env_out"
  say "Restore it with: subboost restore $db_out"
}

restore_cmd() {
  local backup="${1:-}"
  [ -n "$backup" ] || die "Usage: subboost restore <backup.db>"
  load_env
  sudo_do cat "$backup" | database_command verify || die "Not a usable SubBoost backup: $backup. Nothing was changed."
  say "Pausing app and cron to replace the database..."
  compose stop cron app || die "Restore aborted because app and cron could not be paused safely."
  # The current database may be the damaged one that this restore is meant to replace.
  create_verified_backup "$BACKUP_DIR/before-restore-$(date -u +%Y%m%dT%H%M%SZ).db" ||
    say "The current database could not be saved first."
  restore_database "$backup" || die "Database restore failed. app and cron stay stopped; fix the cause and run this command again."
  compose up -d app
  wait_for_health || die "The backup was restored, but the app did not become healthy. Check: subboost logs"
  compose up -d --no-deps cron
  status_cmd
}
