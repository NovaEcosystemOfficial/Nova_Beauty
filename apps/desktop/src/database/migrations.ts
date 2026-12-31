/**
 * Migrazioni schema SQLite idempotenti.
 */
import type Database from "better-sqlite3";
import { SCHEMA_VERSION } from "./schema";

function columnExists(db: Database.Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === column);
}

function addColumnIfMissing(
  db: Database.Database,
  table: string,
  column: string,
  ddlType: string
): void {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddlType}`);
  }
}

/**
 * Porta lo schema alla versione corrente.
 * Sicuro da rieseguire (idempotente).
 */
export function applyMigrations(db: Database.Database): void {
  // Sprint 2 — clienti reali
  addColumnIfMissing(db, "clients", "first_name", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "clients", "last_name", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "clients", "profile_json", "TEXT NOT NULL DEFAULT '{}'");
  addColumnIfMissing(db, "clients", "sync_status", "TEXT NOT NULL DEFAULT 'local'");

  // Backfill nome/cognome da `name` legacy se vuoti
  db.exec(`
    UPDATE clients
    SET
      first_name = CASE
        WHEN TRIM(first_name) = '' AND TRIM(name) != '' THEN TRIM(SUBSTR(name, 1, INSTR(name || ' ', ' ') - 1))
        ELSE first_name
      END,
      last_name = CASE
        WHEN TRIM(last_name) = '' AND TRIM(name) != '' AND INSTR(name, ' ') > 0
          THEN TRIM(SUBSTR(name, INSTR(name, ' ') + 1))
        ELSE last_name
      END
    WHERE TRIM(first_name) = '' OR TRIM(last_name) = '';
  `);

  // Sprint 3 — appuntamenti reali
  addColumnIfMissing(db, "appointments", "title", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "date_iso", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "start_time", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "end_time", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "day_offset", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "appointments", "start_min", "INTEGER NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "appointments", "price", "REAL NOT NULL DEFAULT 0");
  addColumnIfMissing(db, "appointments", "phone", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "email", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "history", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "last_treatment", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "sync_status", "TEXT NOT NULL DEFAULT 'local'");

  // Backfill orari/titolo/data da colonne legacy
  db.exec(`
    UPDATE appointments
    SET
      start_time = CASE WHEN TRIM(start_time) = '' THEN time_label ELSE start_time END,
      end_time = CASE
        WHEN TRIM(end_time) = '' AND TRIM(COALESCE(start_time, time_label, '')) != ''
          THEN time_label
        ELSE end_time
      END,
      title = CASE
        WHEN TRIM(title) = '' AND TRIM(service_name) != '' THEN service_name
        ELSE title
      END,
      status = CASE
        WHEN status = 'previsto' OR status = 'da_confermare' THEN 'prenotato'
        ELSE status
      END
    WHERE TRIM(start_time) = '' OR TRIM(title) = '' OR TRIM(end_time) = ''
       OR status IN ('previsto', 'da_confermare');
  `);

  // Sprint 4 — servizi reali
  addColumnIfMissing(db, "services", "meta_json", "TEXT NOT NULL DEFAULT '{}'");

  // B1 — magazzino persistente
  addColumnIfMissing(db, "products", "meta_json", "TEXT NOT NULL DEFAULT '{}'");

  // B2 — fornitori persistenti (CREATE TABLE IF NOT EXISTS è in schema.ts)

  // Beauty&Souls Cloud — colonne sync + pacchetti + coda/stato.
  // Idempotente: PRAGMA table_info per le colonne, IF NOT EXISTS per le tabelle.
  // Le tabelle nuove sono anche in schema.ts per i DB creati da zero.
  for (const table of [
    "clients",
    "appointments",
    "services",
    "operators",
    "products",
    "suppliers"
  ]) {
    addColumnIfMissing(db, table, "cloud_updated_at", "TEXT");
    addColumnIfMissing(db, table, "sync_status", "TEXT NOT NULL DEFAULT 'local'");
  }
  addColumnIfMissing(db, "operators", "member_uid", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "package_id", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(db, "appointments", "package_name", "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing(
    db,
    "appointments",
    "reminder_minutes",
    "INTEGER NOT NULL DEFAULT 0"
  );

  db.exec(`
    CREATE TABLE IF NOT EXISTS packages (
      id TEXT PRIMARY KEY NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      client_id TEXT NOT NULL DEFAULT '',
      client_name TEXT NOT NULL DEFAULT '',
      service_id TEXT NOT NULL DEFAULT '',
      service_name TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      total_sessions INTEGER NOT NULL DEFAULT 0,
      used_sessions INTEGER NOT NULL DEFAULT 0,
      remaining_sessions INTEGER NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      purchased_at TEXT NOT NULL DEFAULT '',
      expires_at TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      sync_status TEXT NOT NULL DEFAULT 'local',
      cloud_updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sync_queue (
      entity TEXT NOT NULL,
      id TEXT NOT NULL,
      op TEXT NOT NULL DEFAULT 'upsert',
      payload_json TEXT,
      base_updated_at TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      server_data_json TEXT,
      server_updated_at TEXT,
      created_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      PRIMARY KEY (entity, id)
    );

    CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL DEFAULT ''
    );
  `);
  // Colonne extra se sync_queue esisteva già in forma ridotta
  addColumnIfMissing(db, "sync_queue", "state", "TEXT NOT NULL DEFAULT 'pending'");
  addColumnIfMissing(db, "sync_queue", "server_data_json", "TEXT");
  addColumnIfMissing(db, "sync_queue", "server_updated_at", "TEXT");
  addColumnIfMissing(db, "packages", "cloud_updated_at", "TEXT");
  addColumnIfMissing(db, "packages", "sync_status", "TEXT NOT NULL DEFAULT 'local'");

  db.prepare(
    `INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`
  ).run(String(SCHEMA_VERSION));
}
