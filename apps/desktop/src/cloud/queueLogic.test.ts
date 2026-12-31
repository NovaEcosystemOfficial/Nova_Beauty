import { describe, expect, it } from "vitest";
import {
  MAX_PUSH_ATTEMPTS,
  chunk,
  classifyPushResult,
  forceLocalEntry,
  mergeEnqueue,
  needsDiffEnqueue,
  queueEntryToChange
} from "./queueLogic";
import type { QueueEntry } from "./types";

function entry(patch: Partial<QueueEntry> = {}): QueueEntry {
  return {
    entity: "clients",
    id: "c1",
    op: "upsert",
    payload: { name: "Giulia" },
    baseUpdatedAt: "2026-08-01T10:00:00.000Z",
    state: "pending",
    serverData: null,
    serverUpdatedAt: null,
    attempts: 0,
    lastError: null,
    createdAt: "2026-08-01T11:00:00.000Z",
    ...patch
  };
}

describe("mergeEnqueue", () => {
  it("nuova voce parte pending", () => {
    const merged = mergeEnqueue(null, {
      entity: "clients",
      id: "c1",
      op: "upsert",
      payload: { name: "Giulia" },
      baseUpdatedAt: null,
      createdAt: "2026-08-01T11:00:00.000Z"
    });
    expect(merged.state).toBe("pending");
    expect(merged.attempts).toBe(0);
  });

  it("aggiornamento successivo: payload nuovo, base più vecchia conservata", () => {
    const merged = mergeEnqueue(entry(), {
      entity: "clients",
      id: "c1",
      op: "upsert",
      payload: { name: "Giulia Maria" },
      baseUpdatedAt: "2026-08-02T10:00:00.000Z",
      createdAt: "2026-08-02T11:00:00.000Z"
    });
    expect(merged.payload).toEqual({ name: "Giulia Maria" });
    expect(merged.baseUpdatedAt).toBe("2026-08-01T10:00:00.000Z");
    expect(merged.createdAt).toBe("2026-08-01T11:00:00.000Z");
  });

  it("delete dopo upsert diventa delete", () => {
    const merged = mergeEnqueue(entry(), {
      entity: "clients",
      id: "c1",
      op: "delete",
      payload: null,
      baseUpdatedAt: null,
      createdAt: "2026-08-02T11:00:00.000Z"
    });
    expect(merged.op).toBe("delete");
    expect(merged.payload).toBeNull();
    expect(queueEntryToChange(merged).data).toBeNull();
  });

  it("voce in conflitto resta conflitto ma aggiorna il payload locale", () => {
    const conflict = entry({
      state: "conflict",
      serverData: { id: "c1", name: "Giulia Cloud", updatedAt: "2026-08-03T10:00:00.000Z" },
      serverUpdatedAt: "2026-08-03T10:00:00.000Z"
    });
    const merged = mergeEnqueue(conflict, {
      entity: "clients",
      id: "c1",
      op: "upsert",
      payload: { name: "Giulia Locale Nuova" },
      baseUpdatedAt: "2026-08-01T10:00:00.000Z",
      createdAt: "2026-08-04T11:00:00.000Z"
    });
    expect(merged.state).toBe("conflict");
    expect(merged.payload).toEqual({ name: "Giulia Locale Nuova" });
    expect(merged.serverUpdatedAt).toBe("2026-08-03T10:00:00.000Z");
  });

  it("voce in errore torna pending con tentativi azzerati", () => {
    const failed = entry({ state: "error", attempts: MAX_PUSH_ATTEMPTS, lastError: "boom" });
    const merged = mergeEnqueue(failed, {
      entity: "clients",
      id: "c1",
      op: "upsert",
      payload: { name: "Giulia" },
      baseUpdatedAt: null,
      createdAt: "2026-08-05T11:00:00.000Z"
    });
    expect(merged.state).toBe("pending");
    expect(merged.attempts).toBe(0);
    expect(merged.lastError).toBeNull();
  });
});

describe("classifyPushResult", () => {
  it("applied", () => {
    expect(
      classifyPushResult(entry(), {
        entity: "clients",
        id: "c1",
        status: "applied",
        serverUpdatedAt: "2026-08-06T10:00:00.000Z"
      })
    ).toEqual({ kind: "applied", serverUpdatedAt: "2026-08-06T10:00:00.000Z" });
  });

  it("conflict conserva serverData", () => {
    const outcome = classifyPushResult(entry(), {
      entity: "clients",
      id: "c1",
      status: "conflict",
      serverUpdatedAt: "2026-08-06T10:00:00.000Z",
      serverData: { id: "c1", name: "Cloud" }
    });
    expect(outcome.kind).toBe("conflict");
    if (outcome.kind === "conflict") {
      expect(outcome.serverData?.name).toBe("Cloud");
    }
  });

  it("error riprova fino al massimo, poi failed", () => {
    const retry = classifyPushResult(entry({ attempts: 0 }), {
      entity: "clients",
      id: "c1",
      status: "error",
      message: "Validazione fallita"
    });
    expect(retry).toEqual({ kind: "retry", attempts: 1, message: "Validazione fallita" });

    const failed = classifyPushResult(entry({ attempts: MAX_PUSH_ATTEMPTS - 1 }), {
      entity: "clients",
      id: "c1",
      status: "error"
    });
    expect(failed.kind).toBe("failed");
  });
});

describe("forceLocalEntry", () => {
  it("base diventa la versione cloud corrente", () => {
    const conflict = entry({
      state: "conflict",
      serverData: { id: "c1", name: "Cloud" },
      serverUpdatedAt: "2026-08-06T10:00:00.000Z",
      attempts: 2,
      lastError: "conflitto"
    });
    const forced = forceLocalEntry(conflict, { name: "Locale aggiornato" }, "2026-08-07T10:00:00.000Z");
    expect(forced.state).toBe("pending");
    expect(forced.baseUpdatedAt).toBe("2026-08-06T10:00:00.000Z");
    expect(forced.payload).toEqual({ name: "Locale aggiornato" });
    expect(forced.serverData).toBeNull();
    expect(forced.attempts).toBe(0);
  });
});

describe("needsDiffEnqueue", () => {
  it("mai sincronizzata -> accoda (primo collegamento non distruttivo)", () => {
    expect(
      needsDiffEnqueue({
        cloudUpdatedAt: null,
        updatedAt: "2026-08-01T10:00:00.000Z",
        syncStatus: "local",
        queuedState: null
      })
    ).toBe(true);
  });

  it("già in coda o in conflitto -> non accoda", () => {
    expect(
      needsDiffEnqueue({
        cloudUpdatedAt: null,
        updatedAt: "2026-08-01T10:00:00.000Z",
        syncStatus: "pending_push",
        queuedState: "pending"
      })
    ).toBe(false);
    expect(
      needsDiffEnqueue({
        cloudUpdatedAt: "2026-08-01T10:00:00.000Z",
        updatedAt: "2026-08-02T10:00:00.000Z",
        syncStatus: "conflict",
        queuedState: null
      })
    ).toBe(false);
  });

  it("modificata dopo l'ultima versione cloud -> accoda; allineata -> no", () => {
    expect(
      needsDiffEnqueue({
        cloudUpdatedAt: "2026-08-01T10:00:00.000Z",
        updatedAt: "2026-08-02T10:00:00.000Z",
        syncStatus: "synced",
        queuedState: null
      })
    ).toBe(true);
    expect(
      needsDiffEnqueue({
        cloudUpdatedAt: "2026-08-01T10:00:00.000Z",
        updatedAt: "2026-08-01T10:00:00.000Z",
        syncStatus: "synced",
        queuedState: null
      })
    ).toBe(false);
  });
});

describe("chunk", () => {
  it("spezza in batch", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 100)).toEqual([]);
  });
});
