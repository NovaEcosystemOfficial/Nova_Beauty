/**
 * Logica pura della coda di sincronizzazione (testabile senza DB/rete).
 * L'engine in electron/main/cloudSync.ts la applica su SQLite.
 */
import type {
  CloudChange,
  CloudPushResult,
  QueueEntry,
  QueueState
} from "./types";

/** Dopo N errori consecutivi la voce smette di essere riprovata in automatico. */
export const MAX_PUSH_ATTEMPTS = 5;

/** Dimensione massima di un batch POST /api/desktop/sync. */
export const PUSH_BATCH_SIZE = 100;

/**
 * Fonde una nuova modifica locale con la voce già in coda per la stessa
 * entità/id:
 * - vince sempre l'ultima operazione/payload;
 * - `baseUpdatedAt` resta quello più vecchio (la versione cloud da cui
 *   siamo partiti), altrimenti il server non vedrebbe il conflitto;
 * - una voce in conflitto non viene sovrascritta in silenzio: resta
 *   conflitto finché l'utente non sceglie (il payload locale però si
 *   aggiorna, così "Forza locale" invia i dati più recenti);
 * - una voce in errore torna pending con tentativi azzerati.
 */
export function mergeEnqueue(
  existing: QueueEntry | null,
  incoming: Omit<QueueEntry, "state" | "serverData" | "serverUpdatedAt" | "attempts" | "lastError">
): QueueEntry {
  if (!existing) {
    return {
      ...incoming,
      state: "pending",
      serverData: null,
      serverUpdatedAt: null,
      attempts: 0,
      lastError: null
    };
  }
  const keepConflict = existing.state === "conflict";
  return {
    entity: incoming.entity,
    id: incoming.id,
    op: incoming.op,
    payload: incoming.payload,
    baseUpdatedAt: existing.baseUpdatedAt ?? incoming.baseUpdatedAt,
    state: keepConflict ? "conflict" : "pending",
    serverData: keepConflict ? existing.serverData : null,
    serverUpdatedAt: keepConflict ? existing.serverUpdatedAt : null,
    attempts: 0,
    lastError: keepConflict ? existing.lastError : null,
    createdAt: existing.createdAt
  };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function queueEntryToChange(entry: QueueEntry): CloudChange {
  return {
    entity: entry.entity,
    id: entry.id,
    op: entry.op,
    data: entry.op === "upsert" ? entry.payload : null,
    baseUpdatedAt: entry.baseUpdatedAt
  };
}

export type PushOutcome =
  | { kind: "applied"; serverUpdatedAt: string | null }
  | { kind: "conflict"; serverUpdatedAt: string | null; serverData: QueueEntry["serverData"] }
  | { kind: "retry"; attempts: number; message: string }
  | { kind: "failed"; attempts: number; message: string };

/** Classifica il risultato server per una voce di coda. */
export function classifyPushResult(entry: QueueEntry, result: CloudPushResult): PushOutcome {
  if (result.status === "applied") {
    return { kind: "applied", serverUpdatedAt: result.serverUpdatedAt ?? null };
  }
  if (result.status === "conflict") {
    return {
      kind: "conflict",
      serverUpdatedAt: result.serverUpdatedAt ?? result.serverData?.updatedAt ?? null,
      serverData: result.serverData ?? null
    };
  }
  const attempts = entry.attempts + 1;
  const message = result.message?.trim() || "Il server ha rifiutato la modifica.";
  return attempts >= MAX_PUSH_ATTEMPTS
    ? { kind: "failed", attempts, message }
    : { kind: "retry", attempts, message };
}

/**
 * "Forza locale": la voce torna pending con base = versione cloud corrente,
 * così il prossimo push viene accettato e sovrascrive il cloud.
 */
export function forceLocalEntry(
  entry: QueueEntry,
  freshPayload: Record<string, unknown> | null,
  nowIso: string
): QueueEntry {
  return {
    ...entry,
    payload: entry.op === "upsert" ? freshPayload ?? entry.payload : null,
    baseUpdatedAt: entry.serverUpdatedAt ?? entry.baseUpdatedAt,
    state: "pending" as QueueState,
    serverData: null,
    serverUpdatedAt: null,
    attempts: 0,
    lastError: null,
    createdAt: entry.createdAt || nowIso
  };
}

/**
 * Decide se una riga locale va accodata dal diff-scan (primo collegamento e
 * entità senza hook, es. operatori/pacchetti):
 * - mai sincronizzata (cloud_updated_at assente) e non già in coda;
 * - oppure modificata localmente dopo l'ultima versione cloud nota e non
 *   già in coda/conflitto.
 */
export function needsDiffEnqueue(row: {
  cloudUpdatedAt: string | null;
  updatedAt: string;
  syncStatus: string;
  queuedState: QueueState | null;
}): boolean {
  if (row.queuedState) return false;
  if (row.syncStatus === "conflict") return false;
  if (!row.cloudUpdatedAt) return true;
  // Dopo un push/pull riuscito updated_at viene allineato a cloud_updated_at,
  // quindi un updated_at più recente significa modifica locale non inviata
  // (anche per entità senza hook o scritture che li saltano).
  return row.updatedAt > row.cloudUpdatedAt;
}
