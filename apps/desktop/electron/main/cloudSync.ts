/**
 * Beauty&Souls Cloud — motore di sincronizzazione (main process).
 *
 * - Login email/password contro Firebase Auth REST (config pubblica da
 *   GET /api/desktop/config). La password non viene mai salvata; il refresh
 *   token è cifrato con Electron safeStorage in userData e non raggiunge
 *   mai il renderer. L'idToken vive solo in memoria.
 * - Push: coda persistente sync_queue (hook repository + diff-scan),
 *   batch POST /api/desktop/sync con baseUpdatedAt (conflitti espliciti).
 * - Pull: GET /api/desktop/sync, upsert per id, mai cancellazioni locali
 *   per assenza nel cloud (primo collegamento non distruttivo). Le righe
 *   con modifiche locali in coda/conflitto non vengono sovrascritte.
 * - Polling ogni 60s se loggato; sync subito dopo il login.
 */
import { safeStorage } from "electron";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { DatabaseService } from "../../src/database/DatabaseService";
import {
  cloudDocToLocalColumns,
  entityLabel,
  localRowToCloud
} from "../../src/cloud/mappers";
import {
  PUSH_BATCH_SIZE,
  chunk,
  classifyPushResult,
  forceLocalEntry,
  mergeEnqueue,
  needsDiffEnqueue,
  queueEntryToChange
} from "../../src/cloud/queueLogic";
import {
  CLOUD_ENTITIES,
  ENTITY_TABLE,
  type CloudChangeOp,
  type CloudConfig,
  type CloudConflict,
  type CloudDoc,
  type CloudEntity,
  type CloudPullResponse,
  type CloudPushResponse,
  type CloudStatus,
  type CloudSyncSummary,
  type InviteEmployeeInput,
  type InviteEmployeeResult,
  type LocalOperator,
  type LocalRow,
  type QueueEntry,
  type QueueState,
  type SetInviteStatusInput,
  type SetInviteStatusResult,
  type TeamInvite
} from "../../src/cloud/types";
import {
  normalizeTeamInvite,
  normalizeTeamInvites,
  validateInviteInput
} from "../../src/cloud/teamInvites";

export const DEFAULT_CLOUD_BASE_URL = "https://nova-beauty-seven.vercel.app";
const FETCH_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 60_000;
const SESSION_FILE = "beautysouls-cloud-session.json";

export class CloudError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type Session = {
  uid: string;
  email: string;
  refreshToken: string;
  baseUrl: string;
};

type QueueRow = {
  entity: string;
  id: string;
  op: string;
  payload_json: string | null;
  base_updated_at: string | null;
  state: string;
  server_data_json: string | null;
  server_updated_at: string | null;
  created_at: string;
  attempts: number;
  last_error: string | null;
};

function nowIso(): string {
  return new Date().toISOString();
}

function parseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function rowToQueueEntry(row: QueueRow): QueueEntry {
  return {
    entity: row.entity as CloudEntity,
    id: row.id,
    op: row.op === "delete" ? "delete" : "upsert",
    payload: parseJson<Record<string, unknown>>(row.payload_json),
    baseUpdatedAt: row.base_updated_at,
    state: (["pending", "conflict", "error"].includes(row.state)
      ? row.state
      : "pending") as QueueState,
    serverData: parseJson<CloudDoc>(row.server_data_json),
    serverUpdatedAt: row.server_updated_at,
    attempts: row.attempts ?? 0,
    lastError: row.last_error,
    createdAt: row.created_at
  };
}

/** Messaggi italiani per gli errori Firebase Auth REST più comuni. */
function authErrorMessage(code: string): string {
  if (
    code.includes("INVALID_LOGIN_CREDENTIALS") ||
    code.includes("INVALID_PASSWORD") ||
    code.includes("EMAIL_NOT_FOUND") ||
    code.includes("INVALID_EMAIL")
  ) {
    return "Email o password errate. Controlla i dati e riprova.";
  }
  if (code.includes("USER_DISABLED")) {
    return "Questo account è stato disattivato. Contatta l'assistenza Beauty&Souls.";
  }
  if (code.includes("TOO_MANY_ATTEMPTS")) {
    return "Troppi tentativi di accesso. Aspetta qualche minuto e riprova.";
  }
  if (code.includes("TOKEN_EXPIRED") || code.includes("INVALID_REFRESH_TOKEN") || code.includes("USER_NOT_FOUND")) {
    return "Sessione scaduta. Accedi di nuovo con email e password.";
  }
  return "Accesso non riuscito. Riprova tra qualche istante.";
}

export class CloudSyncService {
  private static instance: CloudSyncService | null = null;

  private userDataPath: string | null = null;
  private session: Session | null = null;
  private idToken: string | null = null;
  private idTokenExpiresAt = 0;
  private configCache: { baseUrl: string; config: CloudConfig } | null = null;
  private applyingRemote = false;
  private syncPromise: Promise<CloudSyncSummary> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastError: string | null = null;
  private sessionPersisted = false;

  static getInstance(): CloudSyncService {
    if (!CloudSyncService.instance) {
      CloudSyncService.instance = new CloudSyncService();
    }
    return CloudSyncService.instance;
  }

  /* ---------------------------------------------------------------- */
  /* Avvio / sessione                                                  */
  /* ---------------------------------------------------------------- */

  /** Da chiamare dopo DataEngine.start (DB pronto). Ripristina la sessione. */
  init(userDataPath: string): void {
    this.userDataPath = userDataPath;
    this.restoreSession();
    this.startPolling();
    if (this.session) {
      // Sync di benvenuto senza bloccare l'avvio; errori in lastError.
      void this.syncNow().catch(() => undefined);
    }
  }

  private db(): Database.Database {
    return DatabaseService.getInstance().getConnection();
  }

  private getState(key: string): string | null {
    try {
      const row = this.db()
        .prepare(`SELECT value FROM sync_state WHERE key = ?`)
        .get(key) as { value: string } | undefined;
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  private setState(key: string, value: string | null): void {
    if (value === null) {
      this.db().prepare(`DELETE FROM sync_state WHERE key = ?`).run(key);
    } else {
      this.db()
        .prepare(
          `INSERT INTO sync_state (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(key, value);
    }
  }

  baseUrl(): string {
    const stored = this.session?.baseUrl || this.getState("cloudBaseUrl");
    return (stored || DEFAULT_CLOUD_BASE_URL).replace(/\/+$/, "");
  }

  private sessionFilePath(): string | null {
    return this.userDataPath ? join(this.userDataPath, SESSION_FILE) : null;
  }

  private persistSession(): void {
    const path = this.sessionFilePath();
    if (!path || !this.session) return;
    if (!safeStorage.isEncryptionAvailable()) {
      // Senza cifratura non salviamo il refresh token su disco:
      // la sessione resta valida fino alla chiusura dell'app.
      this.sessionPersisted = false;
      return;
    }
    const encrypted = safeStorage
      .encryptString(this.session.refreshToken)
      .toString("base64");
    writeFileSync(
      path,
      JSON.stringify({
        uid: this.session.uid,
        email: this.session.email,
        baseUrl: this.session.baseUrl,
        refreshTokenEncrypted: encrypted
      }),
      { encoding: "utf8", mode: 0o600 }
    );
    this.sessionPersisted = true;
  }

  private restoreSession(): void {
    const path = this.sessionFilePath();
    if (!path || !existsSync(path)) return;
    try {
      const raw = JSON.parse(readFileSync(path, "utf8")) as {
        uid?: string;
        email?: string;
        baseUrl?: string;
        refreshTokenEncrypted?: string;
      };
      if (!raw.uid || !raw.email || !raw.refreshTokenEncrypted) return;
      if (!safeStorage.isEncryptionAvailable()) return;
      const refreshToken = safeStorage.decryptString(
        Buffer.from(raw.refreshTokenEncrypted, "base64")
      );
      if (!refreshToken) return;
      this.session = {
        uid: raw.uid,
        email: raw.email,
        refreshToken,
        baseUrl: (raw.baseUrl || DEFAULT_CLOUD_BASE_URL).replace(/\/+$/, "")
      };
      this.sessionPersisted = true;
    } catch (error) {
      console.error("[Beauty&Souls Cloud] sessione non ripristinabile:", error);
      this.session = null;
    }
  }

  private clearSessionFile(): void {
    const path = this.sessionFilePath();
    if (path && existsSync(path)) {
      try {
        rmSync(path);
      } catch {
        /* ignore */
      }
    }
    this.sessionPersisted = false;
  }

  /* ---------------------------------------------------------------- */
  /* HTTP / auth                                                       */
  /* ---------------------------------------------------------------- */

  private async fetchJson<T>(
    url: string,
    init: RequestInit = {},
    timeoutMs = FETCH_TIMEOUT_MS
  ): Promise<{ status: number; body: T }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: controller.signal });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new CloudError(
          "NETWORK_TIMEOUT",
          "Il server Beauty&Souls non risponde. Controlla la connessione e riprova."
        );
      }
      throw new CloudError(
        "NETWORK_OFFLINE",
        "Connessione assente o server non raggiungibile. I dati restano salvati sul computer e verranno sincronizzati appena torna la rete."
      );
    } finally {
      clearTimeout(timer);
    }
    const text = await response.text();
    let body: T;
    try {
      body = (text ? JSON.parse(text) : {}) as T;
    } catch {
      throw new CloudError(
        "BAD_RESPONSE",
        "Risposta non valida dal server Beauty&Souls. Riprova tra qualche istante."
      );
    }
    return { status: response.status, body };
  }

  private async fetchConfig(baseUrl: string): Promise<CloudConfig> {
    if (this.configCache?.baseUrl === baseUrl) return this.configCache.config;
    const { status, body } = await this.fetchJson<Partial<CloudConfig>>(
      `${baseUrl}/api/desktop/config`
    );
    if (status !== 200 || !body.apiKey) {
      throw new CloudError(
        "CONFIG_FAILED",
        "Impossibile contattare Beauty&Souls Cloud. Controlla la connessione e riprova."
      );
    }
    const config: CloudConfig = {
      apiKey: body.apiKey,
      authDomain: body.authDomain,
      projectId: body.projectId
    };
    this.configCache = { baseUrl, config };
    return config;
  }

  private normalizeBaseUrl(input?: string): string {
    const raw = (input?.trim() || this.baseUrl()).replace(/\/+$/, "");
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new CloudError("BAD_BASE_URL", "Indirizzo del server non valido.");
    }
    const isLocalhost = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(isLocalhost && url.protocol === "http:")) {
      throw new CloudError(
        "BAD_BASE_URL",
        "L'indirizzo del server deve iniziare con https:// (http è ammesso solo in locale)."
      );
    }
    return raw;
  }

  async login(email: string, password: string, baseUrlInput?: string): Promise<CloudStatus> {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      throw new CloudError("MISSING_CREDENTIALS", "Inserisci email e password.");
    }
    const baseUrl = this.normalizeBaseUrl(baseUrlInput);
    const config = await this.fetchConfig(baseUrl);
    const { status, body } = await this.fetchJson<{
      idToken?: string;
      refreshToken?: string;
      expiresIn?: string;
      localId?: string;
      email?: string;
      error?: { message?: string };
    }>(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password, returnSecureToken: true })
      }
    );
    if (status !== 200 || !body.idToken || !body.refreshToken || !body.localId) {
      const code = body.error?.message ?? "";
      throw new CloudError("LOGIN_FAILED", authErrorMessage(code));
    }

    const previousUid = this.getState("accountUid");
    if (previousUid && previousUid !== body.localId) {
      // Cambio account sullo stesso computer: la coda apparteneva all'altro
      // account, non va spinta nel nuovo. I dati locali restano e verranno
      // trattati come nuovi (base null) al primo sync.
      this.db().exec(`DELETE FROM sync_queue`);
      for (const entity of CLOUD_ENTITIES) {
        this.db()
          .prepare(
            `UPDATE ${ENTITY_TABLE[entity]} SET cloud_updated_at = NULL, sync_status = 'local'`
          )
          .run();
      }
      this.setState("lastSyncAt", null);
    }

    this.session = {
      uid: body.localId,
      email: body.email || cleanEmail,
      refreshToken: body.refreshToken,
      baseUrl
    };
    this.idToken = body.idToken;
    this.idTokenExpiresAt = Date.now() + Number(body.expiresIn ?? 3600) * 1000;
    this.lastError = null;
    this.persistSession();
    this.setState("accountUid", this.session.uid);
    this.setState("accountEmail", this.session.email);
    this.setState("cloudBaseUrl", baseUrl);
    this.startPolling();

    // Sync subito dopo il login: un suo fallimento non annulla l'accesso.
    try {
      await this.syncNow();
    } catch (error) {
      this.lastError =
        error instanceof Error ? error.message : "Sincronizzazione non riuscita.";
    }
    return this.status();
  }

  logout(): CloudStatus {
    this.session = null;
    this.idToken = null;
    this.idTokenExpiresAt = 0;
    this.lastError = null;
    this.clearSessionFile();
    // accountUid resta: serve a rilevare un cambio account al prossimo login.
    this.setState("accountEmail", null);
    return this.status();
  }

  private async ensureIdToken(forceRefresh = false): Promise<string> {
    if (!this.session) {
      throw new CloudError("NOT_LOGGED_IN", "Accedi a Beauty&Souls Cloud per sincronizzare.");
    }
    if (!forceRefresh && this.idToken && Date.now() < this.idTokenExpiresAt - 60_000) {
      return this.idToken;
    }
    const config = await this.fetchConfig(this.session.baseUrl);
    const { status, body } = await this.fetchJson<{
      id_token?: string;
      refresh_token?: string;
      expires_in?: string;
      user_id?: string;
      error?: { message?: string } | string;
    }>(
      `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "refresh_token",
          refresh_token: this.session.refreshToken
        }).toString()
      }
    );
    if (status !== 200 || !body.id_token) {
      const code =
        typeof body.error === "string" ? body.error : (body.error?.message ?? "");
      if (
        code.includes("TOKEN_EXPIRED") ||
        code.includes("INVALID_REFRESH_TOKEN") ||
        code.includes("USER_NOT_FOUND") ||
        code.includes("USER_DISABLED")
      ) {
        this.logout();
      }
      throw new CloudError("SESSION_EXPIRED", authErrorMessage(code || "TOKEN_EXPIRED"));
    }
    this.idToken = body.id_token;
    this.idTokenExpiresAt = Date.now() + Number(body.expires_in ?? 3600) * 1000;
    if (body.refresh_token && body.refresh_token !== this.session.refreshToken) {
      this.session.refreshToken = body.refresh_token;
      this.persistSession();
    }
    return this.idToken;
  }

  /**
   * Chiamata autenticata all'API Beauty&Souls (desktop sync e inviti team),
   * con un retry dopo refresh su 401. Il token resta nel main process.
   */
  private async apiFetch<T>(
    path: string,
    init: RequestInit = {},
    notLoggedInMessage = "Accedi a Beauty&Souls Cloud per sincronizzare."
  ): Promise<T> {
    if (!this.session) {
      throw new CloudError("NOT_LOGGED_IN", notLoggedInMessage);
    }
    const baseUrl = this.session.baseUrl;
    const attempt = async (token: string) =>
      this.fetchJson<T & { error?: string; message?: string }>(`${baseUrl}${path}`, {
        ...init,
        headers: {
          ...(init.headers ?? {}),
          Authorization: `Bearer ${token}`,
          ...(init.body ? { "Content-Type": "application/json" } : {})
        }
      });

    let token = await this.ensureIdToken();
    let { status, body } = await attempt(token);
    if (status === 401) {
      token = await this.ensureIdToken(true);
      ({ status, body } = await attempt(token));
    }
    if (status === 401 || status === 403) {
      throw new CloudError(
        "SESSION_EXPIRED",
        "Sessione scaduta. Accedi di nuovo con email e password."
      );
    }
    if (status < 200 || status >= 300) {
      // Contratto inviti: errori { error }; sync desktop: { message }.
      const serverMessage =
        (typeof body.error === "string" ? body.error.trim() : "") ||
        body.message?.trim() ||
        "";
      throw new CloudError(
        status === 409 ? "DUPLICATE" : status === 400 ? "VALIDATION" : "SERVER_ERROR",
        serverMessage ||
          "Il server Beauty&Souls ha restituito un errore. Riprova tra qualche istante."
      );
    }
    return body;
  }

  /* ---------------------------------------------------------------- */
  /* Coda                                                              */
  /* ---------------------------------------------------------------- */

  private getQueueEntry(entity: CloudEntity, id: string): QueueEntry | null {
    const row = this.db()
      .prepare(`SELECT * FROM sync_queue WHERE entity = ? AND id = ?`)
      .get(entity, id) as QueueRow | undefined;
    return row ? rowToQueueEntry(row) : null;
  }

  private saveQueueEntry(entry: QueueEntry): void {
    this.db()
      .prepare(
        `INSERT INTO sync_queue
           (entity, id, op, payload_json, base_updated_at, state,
            server_data_json, server_updated_at, created_at, attempts, last_error)
         VALUES (@entity, @id, @op, @payload_json, @base_updated_at, @state,
                 @server_data_json, @server_updated_at, @created_at, @attempts, @last_error)
         ON CONFLICT(entity, id) DO UPDATE SET
           op = excluded.op,
           payload_json = excluded.payload_json,
           base_updated_at = excluded.base_updated_at,
           state = excluded.state,
           server_data_json = excluded.server_data_json,
           server_updated_at = excluded.server_updated_at,
           attempts = excluded.attempts,
           last_error = excluded.last_error`
      )
      .run({
        entity: entry.entity,
        id: entry.id,
        op: entry.op,
        payload_json: entry.payload ? JSON.stringify(entry.payload) : null,
        base_updated_at: entry.baseUpdatedAt,
        state: entry.state,
        server_data_json: entry.serverData ? JSON.stringify(entry.serverData) : null,
        server_updated_at: entry.serverUpdatedAt,
        created_at: entry.createdAt,
        attempts: entry.attempts,
        last_error: entry.lastError
      });
  }

  private deleteQueueEntry(entity: CloudEntity, id: string): void {
    this.db()
      .prepare(`DELETE FROM sync_queue WHERE entity = ? AND id = ?`)
      .run(entity, id);
  }

  private localRow(entity: CloudEntity, id: string): LocalRow | null {
    const row = this.db()
      .prepare(`SELECT * FROM ${ENTITY_TABLE[entity]} WHERE id = ?`)
      .get(id) as LocalRow | undefined;
    return row ?? null;
  }

  private setRowSyncStatus(
    entity: CloudEntity,
    id: string,
    syncStatus: string,
    cloudUpdatedAt?: string | null
  ): void {
    if (cloudUpdatedAt === undefined) {
      this.db()
        .prepare(`UPDATE ${ENTITY_TABLE[entity]} SET sync_status = ? WHERE id = ?`)
        .run(syncStatus, id);
    } else {
      // Allinea anche updated_at alla versione cloud: il diff-scan usa
      // updated_at > cloud_updated_at come segnale di modifica locale.
      this.db()
        .prepare(
          `UPDATE ${ENTITY_TABLE[entity]}
           SET sync_status = ?, cloud_updated_at = ?,
               updated_at = COALESCE(?, updated_at)
           WHERE id = ?`
        )
        .run(syncStatus, cloudUpdatedAt, cloudUpdatedAt, id);
    }
  }

  /**
   * Accoda una modifica locale (hook repository / diff-scan).
   * Funziona anche da sloggato: la coda parte al primo login.
   */
  enqueue(entity: CloudEntity, id: string, op: CloudChangeOp): void {
    if (this.applyingRemote || !id) return;
    try {
      const row = op === "upsert" ? this.localRow(entity, id) : null;
      const effectiveOp: CloudChangeOp = op === "upsert" && !row ? "delete" : op;
      const existing = this.getQueueEntry(entity, id);
      const merged = mergeEnqueue(existing, {
        entity,
        id,
        op: effectiveOp,
        payload: row ? localRowToCloud(entity, row) : null,
        baseUpdatedAt: row ? ((row.cloud_updated_at as string | null) ?? null) : null,
        createdAt: nowIso()
      });
      this.saveQueueEntry(merged);
      if (effectiveOp === "upsert" && merged.state === "pending") {
        this.setRowSyncStatus(entity, id, "pending_push");
      }
    } catch (error) {
      // Un errore di accodamento non deve rompere la scrittura locale:
      // il diff-scan recupererà la riga al prossimo sync.
      console.error(`[Beauty&Souls Cloud] enqueue ${entity}/${id} fallita:`, error);
    }
  }

  /** Hook pronti da collegare ai repository esistenti. */
  hooks() {
    const make = (entity: CloudEntity) => ({
      onLocalCreated: (model: { id: string }) => this.enqueue(entity, model.id, "upsert"),
      onLocalUpdated: (model: { id: string }) => this.enqueue(entity, model.id, "upsert"),
      onLocalDeleted: (id: string) => this.enqueue(entity, id, "delete")
    });
    return {
      clients: make("clients"),
      appointments: make("appointments"),
      services: make("services"),
      products: make("products"),
      suppliers: make("suppliers")
    };
  }

  /**
   * Accoda le righe mai sincronizzate o modificate fuori dagli hook
   * (operatori/pacchetti senza scritture UI, dati preesistenti al cloud,
   * scritture che saltano gli hook come la rinomina fornitore sui prodotti).
   */
  private diffScan(): number {
    let enqueued = 0;
    for (const entity of CLOUD_ENTITIES) {
      const rows = this.db()
        .prepare(
          `SELECT t.id, t.updated_at, t.cloud_updated_at, t.sync_status,
                  q.state AS queue_state
           FROM ${ENTITY_TABLE[entity]} t
           LEFT JOIN sync_queue q ON q.entity = ? AND q.id = t.id`
        )
        .all(entity) as Array<{
        id: string;
        updated_at: string;
        cloud_updated_at: string | null;
        sync_status: string;
        queue_state: string | null;
      }>;
      for (const row of rows) {
        const needed = needsDiffEnqueue({
          cloudUpdatedAt: row.cloud_updated_at,
          updatedAt: row.updated_at,
          syncStatus: row.sync_status ?? "local",
          queuedState: (row.queue_state as QueueState | null) ?? null
        });
        if (needed) {
          this.enqueue(entity, row.id, "upsert");
          enqueued += 1;
        }
      }
    }
    return enqueued;
  }

  /* ---------------------------------------------------------------- */
  /* Push / pull                                                       */
  /* ---------------------------------------------------------------- */

  private async pushQueue(summary: CloudSyncSummary): Promise<void> {
    const rows = this.db()
      .prepare(
        `SELECT * FROM sync_queue WHERE state = 'pending' ORDER BY created_at ASC`
      )
      .all() as QueueRow[];
    const entries = rows.map(rowToQueueEntry);
    for (const batch of chunk(entries, PUSH_BATCH_SIZE)) {
      // Payload sempre riletto dalla riga locale corrente (se esiste):
      // evita di inviare snapshot vecchi dopo modifiche ravvicinate.
      const fresh = batch.map((entry) => {
        if (entry.op !== "upsert") return entry;
        const row = this.localRow(entry.entity, entry.id);
        return row
          ? { ...entry, payload: localRowToCloud(entry.entity, row) }
          : { ...entry, op: "delete" as CloudChangeOp, payload: null };
      });
      const response = await this.apiFetch<CloudPushResponse>("/api/desktop/sync", {
        method: "POST",
        body: JSON.stringify({ changes: fresh.map(queueEntryToChange) })
      });
      summary.serverTime = response.serverTime ?? summary.serverTime;
      const byKey = new Map(fresh.map((e) => [`${e.entity}:${e.id}`, e]));
      for (const result of response.results ?? []) {
        const entry = byKey.get(`${result.entity}:${result.id}`);
        if (!entry) continue;
        const outcome = classifyPushResult(entry, result);
        if (outcome.kind === "applied") {
          this.deleteQueueEntry(entry.entity, entry.id);
          if (entry.op === "upsert") {
            this.setRowSyncStatus(
              entry.entity,
              entry.id,
              "synced",
              outcome.serverUpdatedAt ?? response.serverTime ?? nowIso()
            );
          }
          summary.pushed += 1;
        } else if (outcome.kind === "conflict") {
          this.saveQueueEntry({
            ...entry,
            state: "conflict",
            serverData: outcome.serverData,
            serverUpdatedAt: outcome.serverUpdatedAt,
            lastError:
              "Modificato sia sul computer sia nel cloud: scegli quale versione tenere."
          });
          if (entry.op === "upsert") {
            this.setRowSyncStatus(entry.entity, entry.id, "conflict");
          }
          summary.conflicts += 1;
        } else {
          this.saveQueueEntry({
            ...entry,
            state: outcome.kind === "failed" ? "error" : "pending",
            attempts: outcome.attempts,
            lastError: outcome.message
          });
          summary.errors += 1;
        }
      }
    }
  }

  /** Scrive un documento cloud in locale (pull o risoluzione "Usa cloud"). */
  private applyRemoteDoc(entity: CloudEntity, doc: CloudDoc): void {
    const existing = this.localRow(entity, doc.id) ?? undefined;
    const columns = cloudDocToLocalColumns(entity, doc, existing);
    const table = ENTITY_TABLE[entity];
    const updatedAt = doc.updatedAt || nowIso();
    const createdAt = doc.createdAt || (existing?.created_at as string) || updatedAt;
    const all: Record<string, string | number | null> = {
      ...columns,
      created_at: createdAt,
      updated_at: updatedAt,
      cloud_updated_at: updatedAt,
      sync_status: "synced"
    };
    if (existing) {
      const assignments = Object.keys(all)
        .map((col) => `${col} = @${col}`)
        .join(", ");
      this.db()
        .prepare(`UPDATE ${table} SET ${assignments} WHERE id = @id`)
        .run({ ...all, id: doc.id });
    } else {
      const cols = ["id", ...Object.keys(all)];
      this.db()
        .prepare(
          `INSERT INTO ${table} (${cols.join(", ")})
           VALUES (${cols.map((c) => `@${c}`).join(", ")})`
        )
        .run({ ...all, id: doc.id });
    }
  }

  private async pullAll(summary: CloudSyncSummary): Promise<void> {
    const data = await this.apiFetch<CloudPullResponse>("/api/desktop/sync", {
      method: "GET"
    });
    summary.serverTime = data.serverTime ?? summary.serverTime;
    if (data.account?.uid && this.session && data.account.uid !== this.session.uid) {
      throw new CloudError(
        "ACCOUNT_MISMATCH",
        "I dati cloud appartengono a un altro account. Esci e accedi con l'account corretto."
      );
    }
    this.applyingRemote = true;
    try {
      const tx = this.db().transaction(() => {
        for (const entity of CLOUD_ENTITIES) {
          const docs = (data[entity] ?? []) as CloudDoc[];
          for (const doc of docs) {
            if (!doc?.id) continue;
            // Mai sovrascrivere modifiche locali non ancora inviate o in
            // conflitto: le risolve il push (o l'utente), non il pull.
            if (this.getQueueEntry(entity, doc.id)) {
              summary.skippedPending += 1;
              continue;
            }
            this.applyRemoteDoc(entity, doc);
            summary.pulled += 1;
          }
        }
      });
      tx();
    } finally {
      this.applyingRemote = false;
    }
  }

  /**
   * Sync completo: diff-scan -> push coda -> pull snapshot.
   * Il pull finale recepisce anche gli effetti lato server (es. scalare
   * seduta pacchetto e magazzino al completamento appuntamento).
   */
  syncNow(): Promise<CloudSyncSummary> {
    if (this.syncPromise) return this.syncPromise;
    this.syncPromise = (async () => {
      if (!this.session) {
        throw new CloudError(
          "NOT_LOGGED_IN",
          "Accedi a Beauty&Souls Cloud per sincronizzare."
        );
      }
      const summary: CloudSyncSummary = {
        pushed: 0,
        pulled: 0,
        conflicts: 0,
        errors: 0,
        skippedPending: 0,
        serverTime: null
      };
      try {
        this.diffScan();
        await this.pushQueue(summary);
        await this.pullAll(summary);
        this.setState("lastSyncAt", summary.serverTime || nowIso());
        this.lastError =
          summary.conflicts > 0
            ? `${summary.conflicts} conflitto/i da risolvere nella sezione Beauty&Souls Cloud.`
            : summary.errors > 0
              ? "Alcune modifiche non sono state accettate dal server: controlla la sezione Beauty&Souls Cloud."
              : null;
        return summary;
      } catch (error) {
        this.lastError =
          error instanceof Error ? error.message : "Sincronizzazione non riuscita.";
        throw error;
      } finally {
        this.syncPromise = null;
      }
    })();
    return this.syncPromise;
  }

  private startPolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      if (this.session && !this.syncPromise) {
        void this.syncNow().catch(() => undefined);
      }
    }, POLL_INTERVAL_MS);
    // Non tenere vivo il processo solo per il polling.
    this.pollTimer.unref?.();
  }

  /* ---------------------------------------------------------------- */
  /* Inviti dipendenti PWA (/api/team/invites)                         */
  /* ---------------------------------------------------------------- */

  private requireTeamSession(): void {
    if (!this.session) {
      throw new CloudError(
        "NOT_LOGGED_IN",
        "Accedi da Impostazioni \u2192 Account Beauty&Souls Cloud per invitare una dipendente."
      );
    }
  }

  /** Operatrici locali SQLite: quelle assegnabili agli appuntamenti in agenda. */
  listLocalOperators(): LocalOperator[] {
    try {
      const rows = this.db()
        .prepare(
          `SELECT id, name, email, role, status, member_uid
           FROM operators ORDER BY name COLLATE NOCASE ASC`
        )
        .all() as Array<{
        id: string;
        name: string;
        email: string;
        role: string;
        status: string;
        member_uid: string;
      }>;
      return rows.map((row) => ({
        id: row.id,
        name: row.name ?? "",
        email: row.email ?? "",
        role: row.role ?? "",
        status: row.status ?? "",
        memberUid: row.member_uid ?? ""
      }));
    } catch {
      return [];
    }
  }

  private localOperatorPresent(operatorId: string): boolean {
    try {
      const row = this.db()
        .prepare(`SELECT id FROM operators WHERE id = ?`)
        .get(operatorId) as { id: string } | undefined;
      return Boolean(row);
    } catch {
      return false;
    }
  }

  /** Sync dopo un'azione invito: un suo fallimento non annulla l'azione server. */
  private async syncAfterInviteAction(): Promise<string | null> {
    try {
      await this.syncNow();
      return null;
    } catch (error) {
      return error instanceof Error
        ? error.message
        : "Sincronizzazione non riuscita: riprova con Sincronizza ora.";
    }
  }

  async listInvites(): Promise<TeamInvite[]> {
    this.requireTeamSession();
    const body = await this.apiFetch<{ invites?: unknown }>(
      "/api/team/invites",
      {},
      "Accedi da Impostazioni \u2192 Account Beauty&Souls Cloud per vedere le dipendenti invitate."
    );
    return normalizeTeamInvites(body);
  }

  async inviteEmployee(input: InviteEmployeeInput): Promise<InviteEmployeeResult> {
    this.requireTeamSession();
    const validation = validateInviteInput(input ?? {});
    if (!validation.ok) {
      throw new CloudError("VALIDATION", validation.message);
    }
    const body = await this.apiFetch<{ operatorId?: string; status?: string }>(
      "/api/team/invites",
      { method: "POST", body: JSON.stringify(validation.value) },
      "Accedi da Impostazioni \u2192 Account Beauty&Souls Cloud per invitare una dipendente."
    );
    const created = normalizeTeamInvite({
      operatorId: body.operatorId,
      displayName: validation.value.displayName,
      email: validation.value.email,
      role: validation.value.role,
      status: body.status
    });
    if (!created) {
      throw new CloudError(
        "SERVER_ERROR",
        "Invito creato ma risposta del server non riconosciuta: aggiorna la lista dipendenti."
      );
    }
    // L'operatrice creata sul server deve arrivare in SQLite con lo stesso id
    // per essere assegnabile in agenda: sync immediato, nessun duplicato locale.
    const syncError = await this.syncAfterInviteAction();
    return {
      operatorId: created.operatorId,
      status: created.status,
      localOperatorPresent: this.localOperatorPresent(created.operatorId),
      syncError
    };
  }

  async setInviteStatus(input: SetInviteStatusInput): Promise<SetInviteStatusResult> {
    this.requireTeamSession();
    const operatorId = (input?.operatorId ?? "").trim();
    const action = input?.action;
    if (!operatorId || !["disable", "enable", "remove"].includes(action ?? "")) {
      throw new CloudError("VALIDATION", "Azione non valida per questa dipendente.");
    }
    await this.apiFetch<{ ok?: boolean }>(
      "/api/team/invites",
      { method: "PATCH", body: JSON.stringify({ operatorId, action }) },
      "Accedi da Impostazioni \u2192 Account Beauty&Souls Cloud per gestire le dipendenti."
    );
    // Allinea subito la copia locale: il pull non cancella le righe assenti nel
    // cloud, quindi senza questo passaggio una rimossa resterebbe assegnabile
    // in agenda e una disattivata risulterebbe ancora attiva sul computer.
    try {
      if (action === "remove") {
        this.db().prepare(`DELETE FROM operators WHERE id = ?`).run(operatorId);
        this.db()
          .prepare(`DELETE FROM sync_queue WHERE entity = 'operators' AND id = ?`)
          .run(operatorId);
      } else {
        // updated_at allineato alla versione cloud: il diff-scan non deve
        // rispingere questa modifica come se fosse locale.
        this.db()
          .prepare(
            `UPDATE operators
             SET status = ?, updated_at = COALESCE(cloud_updated_at, updated_at)
             WHERE id = ?`
          )
          .run(action === "disable" ? "inattivo" : "attivo", operatorId);
      }
    } catch (error) {
      console.error("[Beauty&Souls Cloud] allineamento operatrice locale fallito:", error);
    }
    const syncError = await this.syncAfterInviteAction();
    return { ok: true, syncError };
  }

  /* ---------------------------------------------------------------- */
  /* Stato / conflitti                                                 */
  /* ---------------------------------------------------------------- */

  status(): CloudStatus {
    let pendingCount = 0;
    let conflictCount = 0;
    let errorCount = 0;
    try {
      const rows = this.db()
        .prepare(`SELECT state, COUNT(*) AS n FROM sync_queue GROUP BY state`)
        .all() as Array<{ state: string; n: number }>;
      for (const row of rows) {
        if (row.state === "pending") pendingCount = row.n;
        if (row.state === "conflict") conflictCount = row.n;
        if (row.state === "error") errorCount = row.n;
      }
    } catch {
      /* DB non pronto: conteggi a zero */
    }
    return {
      loggedIn: Boolean(this.session),
      email: this.session?.email ?? null,
      uid: this.session?.uid ?? null,
      baseUrl: this.baseUrl(),
      lastSyncAt: this.getState("lastSyncAt"),
      pendingCount,
      conflictCount,
      errorCount,
      syncing: Boolean(this.syncPromise),
      lastError: this.lastError,
      sessionPersisted: this.sessionPersisted
    };
  }

  conflicts(): CloudConflict[] {
    const rows = this.db()
      .prepare(
        `SELECT * FROM sync_queue WHERE state IN ('conflict', 'error')
         ORDER BY created_at ASC`
      )
      .all() as QueueRow[];
    return rows.map((row) => {
      const entry = rowToQueueEntry(row);
      return {
        entity: entry.entity,
        id: entry.id,
        op: entry.op,
        state: entry.state,
        label: entityLabel(entry.entity, entry.payload ?? entry.serverData, entry.id),
        localData: entry.payload,
        serverData: entry.serverData,
        serverUpdatedAt: entry.serverUpdatedAt,
        attempts: entry.attempts,
        lastError: entry.lastError
      };
    });
  }

  /**
   * Risolve un conflitto/errore:
   * - "cloud": applica serverData in locale (o elimina la riga locale se
   *   nel cloud non esiste più) e scarta la modifica locale in coda.
   * - "local": re-accoda con base = versione cloud corrente ("Forza
   *   locale") e sincronizza subito.
   */
  async resolveConflict(
    entity: CloudEntity,
    id: string,
    choice: "cloud" | "local"
  ): Promise<CloudStatus> {
    const entry = this.getQueueEntry(entity, id);
    if (!entry) {
      throw new CloudError("CONFLICT_NOT_FOUND", "Conflitto non trovato: aggiorna la lista.");
    }
    if (choice === "cloud") {
      this.applyingRemote = true;
      try {
        if (entry.serverData) {
          this.applyRemoteDoc(entity, entry.serverData);
        } else if (entry.state === "conflict") {
          // Nel cloud è stato eliminato: allinea il locale.
          this.db()
            .prepare(`DELETE FROM ${ENTITY_TABLE[entity]} WHERE id = ?`)
            .run(id);
        } else if (entry.op === "upsert") {
          // Errore senza dati cloud: scarta solo la voce, i dati locali
          // restano e il diff-scan li riaccoderà al prossimo sync.
          this.setRowSyncStatus(entity, id, "local", null);
        }
      } finally {
        this.applyingRemote = false;
      }
      this.deleteQueueEntry(entity, id);
      return this.status();
    }

    const row = entry.op === "upsert" ? this.localRow(entity, id) : null;
    const forced = forceLocalEntry(
      entry,
      row ? localRowToCloud(entity, row) : null,
      nowIso()
    );
    // Se la riga locale non esiste più, "forza locale" significa delete.
    if (entry.op === "upsert" && !row) {
      forced.op = "delete";
      forced.payload = null;
    }
    this.saveQueueEntry(forced);
    if (forced.op === "upsert") {
      this.setRowSyncStatus(entity, id, "pending_push");
    }
    if (this.session) {
      await this.syncNow().catch(() => undefined);
    }
    return this.status();
  }
}
