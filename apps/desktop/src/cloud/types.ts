/**
 * Tipi del contratto API desktop <-> Beauty&Souls Cloud (PWA).
 *
 * Contratto (produzione https://nova-beauty-seven.vercel.app):
 * - GET  /api/desktop/config -> { apiKey, authDomain, projectId }
 * - GET  /api/desktop/sync (Bearer idToken) -> snapshot completo
 * - POST /api/desktop/sync (Bearer idToken) -> push cambiamenti con
 *   controllo ottimistico su baseUpdatedAt.
 *
 * I documenti cloud hanno sempre { id, createdAt ISO, updatedAt ISO }.
 */

export const CLOUD_ENTITIES = [
  "clients",
  "services",
  "appointments",
  "operators",
  "packages",
  "products",
  "suppliers"
] as const;

export type CloudEntity = (typeof CLOUD_ENTITIES)[number];

/** Tabella SQLite locale per ciascuna entità cloud. */
export const ENTITY_TABLE: Record<CloudEntity, string> = {
  clients: "clients",
  services: "services",
  appointments: "appointments",
  operators: "operators",
  packages: "packages",
  products: "products",
  suppliers: "suppliers"
};

export type CloudDoc = Record<string, unknown> & {
  id: string;
  createdAt?: string;
  updatedAt?: string;
};

/** Riga SQLite locale (colonne snake_case). */
export type LocalRow = Record<string, unknown>;

/** Valori scrivibili in SQLite per una riga mappata dal cloud. */
export type LocalColumns = Record<string, string | number | null>;

export type CloudConfig = {
  apiKey: string;
  authDomain?: string;
  projectId?: string;
};

export type CloudPullResponse = {
  account: { uid: string; email: string };
  profile?: Record<string, unknown> | null;
  clients: CloudDoc[];
  services: CloudDoc[];
  appointments: CloudDoc[];
  operators: CloudDoc[];
  packages: CloudDoc[];
  products: CloudDoc[];
  suppliers: CloudDoc[];
  serverTime: string;
};

export type CloudChangeOp = "upsert" | "delete";

export type CloudChange = {
  entity: CloudEntity;
  id: string;
  op: CloudChangeOp;
  data: Record<string, unknown> | null;
  baseUpdatedAt: string | null;
};

export type CloudPushResult = {
  entity: CloudEntity;
  id: string;
  status: "applied" | "conflict" | "error";
  serverUpdatedAt?: string | null;
  serverData?: CloudDoc | null;
  message?: string;
};

export type CloudPushResponse = {
  results: CloudPushResult[];
  serverTime: string;
};

/** Stato di sincronizzazione di una riga locale. */
export type RowSyncStatus = "local" | "pending_push" | "synced" | "conflict";

/** Stato di una voce in sync_queue. */
export type QueueState = "pending" | "conflict" | "error";

export type QueueEntry = {
  entity: CloudEntity;
  id: string;
  op: CloudChangeOp;
  payload: Record<string, unknown> | null;
  baseUpdatedAt: string | null;
  state: QueueState;
  serverData: CloudDoc | null;
  serverUpdatedAt: string | null;
  attempts: number;
  lastError: string | null;
  createdAt: string;
};

/** Stato esposto al renderer (mai token). */
export type CloudStatus = {
  loggedIn: boolean;
  email: string | null;
  uid: string | null;
  baseUrl: string;
  lastSyncAt: string | null;
  pendingCount: number;
  conflictCount: number;
  errorCount: number;
  syncing: boolean;
  lastError: string | null;
  /** false se safeStorage non può cifrare: la sessione non sopravvive al riavvio. */
  sessionPersisted: boolean;
};

export type CloudSyncSummary = {
  pushed: number;
  pulled: number;
  conflicts: number;
  errors: number;
  skippedPending: number;
  serverTime: string | null;
};

/** Conflitto/errore esposto al renderer per la risoluzione manuale. */
export type CloudConflict = {
  entity: CloudEntity;
  id: string;
  op: CloudChangeOp;
  state: QueueState;
  /** Etichetta leggibile ricavata dal payload locale o dai dati cloud. */
  label: string;
  localData: Record<string, unknown> | null;
  serverData: CloudDoc | null;
  serverUpdatedAt: string | null;
  attempts: number;
  lastError: string | null;
};

/* ------------------------------------------------------------------ */
/* Inviti dipendenti PWA (POST/GET/PATCH /api/team/invites)            */
/* ------------------------------------------------------------------ */

export type TeamInviteRole = "operator" | "readonly";
export type TeamInviteStatus = "invited" | "active" | "disabled";
export type TeamInviteAction = "disable" | "enable" | "remove";

export type TeamInvite = {
  operatorId: string;
  displayName: string;
  email: string;
  role: TeamInviteRole;
  status: TeamInviteStatus;
};

export type InviteEmployeeInput = {
  displayName: string;
  email: string;
  role: TeamInviteRole;
  /** Id operatrice locale già esistente con la stessa email: evita duplicati. */
  operatorId?: string;
};

export type InviteEmployeeResult = {
  operatorId: string;
  status: TeamInviteStatus;
  /** true se dopo il sync l'operatrice è presente in SQLite (assegnabile in agenda). */
  localOperatorPresent: boolean;
  /** Invito creato ma sync non riuscito: l'operatrice arriverà al prossimo sync. */
  syncError: string | null;
};

export type SetInviteStatusInput = {
  operatorId: string;
  action: TeamInviteAction;
};

export type SetInviteStatusResult = {
  ok: true;
  syncError: string | null;
};

/** Operatrice locale SQLite (tabella operators), esposta al renderer senza token. */
export type LocalOperator = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  memberUid: string;
};
