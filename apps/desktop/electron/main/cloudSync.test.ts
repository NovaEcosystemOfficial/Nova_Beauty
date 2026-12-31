/**
 * Test di integrazione engine cloud con server fake che implementa il
 * contratto /api/desktop/* (nessuna rete, nessuna credenziale reale).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(`enc:${value}`),
    decryptString: (buffer: Buffer) => buffer.toString().replace(/^enc:/, "")
  }
}));

import { DatabaseService } from "../../src/database/DatabaseService";
import { CloudSyncService } from "./cloudSync";
import type { CloudDoc, CloudEntity } from "../../src/cloud/types";

/* ---------------- Server fake ---------------- */

const store: Record<CloudEntity, Map<string, CloudDoc>> = {
  clients: new Map(),
  services: new Map(),
  appointments: new Map(),
  operators: new Map(),
  packages: new Map(),
  products: new Map(),
  suppliers: new Map()
};
const invites = new Map<
  string,
  { operatorId: string; displayName: string; email: string; role: string; status: string }
>();
let tick = 0;
function serverNow(): string {
  tick += 1;
  return new Date(Date.UTC(2026, 7, 1, 10, 0, tick)).toISOString();
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

async function fakeFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? "GET";
  if (url.endsWith("/api/desktop/config")) {
    return jsonResponse(200, {
      apiKey: "fake-api-key",
      authDomain: "fake.firebaseapp.com",
      projectId: "fake"
    });
  }
  if (url.includes("identitytoolkit.googleapis.com")) {
    const body = JSON.parse(String(init.body)) as { email: string; password: string };
    if (body.password !== "password-corretta") {
      return jsonResponse(400, { error: { message: "INVALID_LOGIN_CREDENTIALS" } });
    }
    return jsonResponse(200, {
      idToken: "fake-id-token",
      refreshToken: "fake-refresh-token",
      expiresIn: "3600",
      localId: "uid-1",
      email: body.email
    });
  }
  if (url.includes("securetoken.googleapis.com")) {
    return jsonResponse(200, {
      id_token: "fake-id-token-2",
      refresh_token: "fake-refresh-token",
      expires_in: "3600",
      user_id: "uid-1"
    });
  }
  if (url.endsWith("/api/desktop/sync") && method === "GET") {
    const snapshot: Record<string, unknown> = {
      account: { uid: "uid-1", email: "titolare@example.it" },
      profile: null,
      serverTime: serverNow()
    };
    for (const [entity, docs] of Object.entries(store)) {
      snapshot[entity] = [...docs.values()];
    }
    return jsonResponse(200, snapshot);
  }
  if (url.endsWith("/api/desktop/sync") && method === "POST") {
    const { changes } = JSON.parse(String(init.body)) as {
      changes: Array<{
        entity: CloudEntity;
        id: string;
        op: "upsert" | "delete";
        data: Record<string, unknown> | null;
        baseUpdatedAt: string | null;
      }>;
    };
    const results = changes.map((change) => {
      const existing = store[change.entity].get(change.id);
      if (existing && change.baseUpdatedAt !== existing.updatedAt) {
        return {
          entity: change.entity,
          id: change.id,
          status: "conflict",
          serverUpdatedAt: existing.updatedAt,
          serverData: existing
        };
      }
      const updatedAt = serverNow();
      if (change.op === "delete") {
        store[change.entity].delete(change.id);
      } else {
        store[change.entity].set(change.id, {
          ...(existing ?? {}),
          ...(change.data ?? {}),
          id: change.id,
          createdAt: existing?.createdAt ?? updatedAt,
          updatedAt
        });
      }
      return {
        entity: change.entity,
        id: change.id,
        status: "applied",
        serverUpdatedAt: updatedAt
      };
    });
    return jsonResponse(200, { results, serverTime: serverNow() });
  }
  if (url.endsWith("/api/team/invites")) {
    const auth = (init.headers as Record<string, string> | undefined)?.Authorization;
    if (!auth?.startsWith("Bearer ")) {
      return jsonResponse(401, { error: "Non autorizzata" });
    }
    if (method === "GET") {
      return jsonResponse(200, { invites: [...invites.values()] });
    }
    if (method === "POST") {
      const body = JSON.parse(String(init.body)) as {
        displayName: string;
        email: string;
        role: string;
        operatorId?: string;
      };
      if ([...invites.values()].some((i) => i.email === body.email)) {
        return jsonResponse(409, {
          error: "Questa email è già stata invitata nel centro."
        });
      }
      const operatorId = body.operatorId ?? `op-${invites.size + 1}`;
      invites.set(operatorId, {
        operatorId,
        displayName: body.displayName,
        email: body.email,
        role: body.role,
        status: "invited"
      });
      const now = serverNow();
      store.operators.set(operatorId, {
        id: operatorId,
        displayName: body.displayName,
        email: body.email,
        role: body.role,
        status: "invited",
        createdAt: now,
        updatedAt: now
      });
      return jsonResponse(201, { operatorId, status: "invited" });
    }
    if (method === "PATCH") {
      const body = JSON.parse(String(init.body)) as {
        operatorId: string;
        action: "disable" | "enable" | "remove";
      };
      const invite = invites.get(body.operatorId);
      if (!invite) return jsonResponse(400, { error: "Dipendente non trovata." });
      if (body.action === "remove") {
        invites.delete(body.operatorId);
        store.operators.delete(body.operatorId);
      } else {
        invite.status = body.action === "disable" ? "disabled" : "active";
        const doc = store.operators.get(body.operatorId);
        if (doc) {
          store.operators.set(body.operatorId, {
            ...doc,
            status: invite.status,
            updatedAt: serverNow()
          });
        }
      }
      return jsonResponse(200, { ok: true });
    }
  }
  return jsonResponse(404, { message: `URL non gestito nel fake: ${url}` });
}

/* ---------------- Scenario ---------------- */

const cloud = CloudSyncService.getInstance();
let db: ReturnType<DatabaseService["getConnection"]>;

function insertClient(id: string, firstName: string, extra: Record<string, unknown> = {}) {
  const now = "2026-07-20T09:00:00.000Z";
  db.prepare(
    `INSERT INTO clients (id, created_at, updated_at, first_name, last_name, name,
       phone, email, birthday, notes, favorite, status, profile_json, sync_status, cloud_updated_at)
     VALUES (@id, @now, @updated_at, @first_name, 'Rossi', @name, '', '', '', '', 0,
             'attivo', '{}', @sync_status, @cloud_updated_at)`
  ).run({
    id,
    now,
    name: `${firstName} Rossi`,
    first_name: firstName,
    updated_at: extra.updated_at ?? now,
    sync_status: extra.sync_status ?? "local",
    cloud_updated_at: extra.cloud_updated_at ?? null
  });
}

beforeAll(() => {
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  const userData = mkdtempSync(join(tmpdir(), "beautysouls-cloud-test-"));
  DatabaseService.getInstance().initialize(userData);
  db = DatabaseService.getInstance().getConnection();
  cloud.init(userData);
});

describe("engine Beauty&Souls Cloud (server fake)", () => {
  it("login con password errata dà errore italiano", async () => {
    await expect(cloud.login("titolare@example.it", "sbagliata")).rejects.toThrow(
      "Email o password errate"
    );
    expect(cloud.status().loggedIn).toBe(false);
  });

  it("primo collegamento: push locali preesistenti + pull cloud, senza cancellare", async () => {
    insertClient("c-locale", "Giulia");
    // Riga già allineata in passato ma assente nel cloud: il pull non la cancella.
    insertClient("c-solo-locale", "Anna", {
      sync_status: "synced",
      cloud_updated_at: "2026-07-20T09:00:00.000Z"
    });
    store.services.set("s-cloud", {
      id: "s-cloud",
      name: "Pulizia viso",
      category: "Viso",
      price: 60,
      durationMinutes: 75,
      description: "",
      active: true,
      recallAfterDays: 30,
      consumptions: [],
      createdAt: "2026-07-01T10:00:00.000Z",
      updatedAt: "2026-07-01T10:00:00.000Z"
    });

    const status = await cloud.login("titolare@example.it", "password-corretta");
    expect(status.loggedIn).toBe(true);
    expect(status.email).toBe("titolare@example.it");
    expect(status.pendingCount).toBe(0);
    expect(status.lastSyncAt).toBeTruthy();

    // Cliente locale spinto nel cloud
    expect(store.clients.get("c-locale")?.name).toBe("Giulia");
    // Servizio cloud tirato in locale
    const service = db
      .prepare(`SELECT name, duration_min, sync_status FROM services WHERE id = 's-cloud'`)
      .get() as { name: string; duration_min: number; sync_status: string };
    expect(service).toEqual({
      name: "Pulizia viso",
      duration_min: 75,
      sync_status: "synced"
    });
    // Riga solo-locale sopravvissuta al pull
    const survivor = db
      .prepare(`SELECT id FROM clients WHERE id = 'c-solo-locale'`)
      .get();
    expect(survivor).toBeTruthy();
  });

  it("modifica locale via hook viene spinta al sync successivo", async () => {
    db.prepare(
      `UPDATE clients SET phone = '3331234567', updated_at = '2026-08-02T09:00:00.000Z'
       WHERE id = 'c-locale'`
    ).run();
    cloud.enqueue("clients", "c-locale", "upsert");
    expect(cloud.status().pendingCount).toBe(1);

    const summary = await cloud.syncNow();
    expect(summary.pushed).toBe(1);
    expect(store.clients.get("c-locale")?.phone).toBe("3331234567");
    expect(cloud.status().pendingCount).toBe(0);
  });

  it("conflitto: modifica su entrambi i lati, risoluzione Usa cloud", async () => {
    // Il cloud cambia "da telefono"
    const cloudDoc = store.clients.get("c-locale")!;
    store.clients.set("c-locale", {
      ...cloudDoc,
      phone: "3339999999",
      updatedAt: serverNow()
    });
    // E il desktop cambia partendo dalla vecchia base
    db.prepare(
      `UPDATE clients SET phone = '3330000000', updated_at = '2026-08-03T09:00:00.000Z'
       WHERE id = 'c-locale'`
    ).run();
    cloud.enqueue("clients", "c-locale", "upsert");

    const summary = await cloud.syncNow();
    expect(summary.conflicts).toBe(1);
    expect(cloud.status().conflictCount).toBe(1);
    // Il pull non ha sovrascritto la modifica locale in conflitto
    const local = db
      .prepare(`SELECT phone, sync_status FROM clients WHERE id = 'c-locale'`)
      .get() as { phone: string; sync_status: string };
    expect(local.phone).toBe("3330000000");
    expect(local.sync_status).toBe("conflict");

    const conflicts = cloud.conflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].label).toContain("Giulia");

    await cloud.resolveConflict("clients", "c-locale", "cloud");
    const resolved = db
      .prepare(`SELECT phone, sync_status FROM clients WHERE id = 'c-locale'`)
      .get() as { phone: string; sync_status: string };
    expect(resolved.phone).toBe("3339999999");
    expect(resolved.sync_status).toBe("synced");
    expect(cloud.status().conflictCount).toBe(0);
  });

  it("conflitto su delete: Forza locale elimina nel cloud", async () => {
    db.prepare(`DELETE FROM clients WHERE id = 'c-locale'`).run();
    cloud.enqueue("clients", "c-locale", "delete");

    const summary = await cloud.syncNow();
    // baseUpdatedAt null su documento esistente -> conflitto nel fake
    expect(summary.conflicts).toBe(1);

    await cloud.resolveConflict("clients", "c-locale", "local");
    expect(store.clients.has("c-locale")).toBe(false);
    expect(cloud.status().conflictCount).toBe(0);
    expect(cloud.status().pendingCount).toBe(0);
  });

  it("pacchetto dal cloud arriva nella tabella packages", async () => {
    store.packages.set("pk1", {
      id: "pk1",
      clientId: "c-solo-locale",
      clientNameSnapshot: "Anna Rossi",
      serviceId: "s-cloud",
      serviceNameSnapshot: "Pulizia viso",
      name: "Pacchetto viso x5",
      totalSessions: 5,
      usedSessions: 1,
      remainingSessions: 4,
      price: 250,
      purchasedAt: "2026-07-15T10:00:00.000Z",
      expiresAt: "2027-01-15T10:00:00.000Z",
      notes: "",
      createdAt: "2026-07-15T10:00:00.000Z",
      updatedAt: "2026-07-15T10:00:00.000Z"
    });
    const summary = await cloud.syncNow();
    expect(summary.pulled).toBeGreaterThan(0);
    const pkg = db
      .prepare(
        `SELECT name, total_sessions, remaining_sessions, sync_status
         FROM packages WHERE id = 'pk1'`
      )
      .get() as Record<string, unknown>;
    expect(pkg).toEqual({
      name: "Pacchetto viso x5",
      total_sessions: 5,
      remaining_sessions: 4,
      sync_status: "synced"
    });
  });

  it("invito dipendente: crea sul server, sync la porta in SQLite con lo stesso id", async () => {
    const result = await cloud.inviteEmployee({
      displayName: "Maria Rossi",
      email: "Maria@Esempio.it",
      role: "operator"
    });
    expect(result.status).toBe("invited");
    expect(result.syncError).toBeNull();
    expect(result.localOperatorPresent).toBe(true);

    const local = cloud.listLocalOperators().find((op) => op.id === result.operatorId);
    expect(local).toMatchObject({
      name: "Maria Rossi",
      email: "maria@esempio.it",
      status: "invitato"
    });

    const list = await cloud.listInvites();
    expect(list).toEqual([
      {
        operatorId: result.operatorId,
        displayName: "Maria Rossi",
        email: "maria@esempio.it",
        role: "operator",
        status: "invited"
      }
    ]);

    // Duplicato: messaggio server mostrato tale e quale
    await expect(
      cloud.inviteEmployee({
        displayName: "Maria Rossi",
        email: "maria@esempio.it",
        role: "readonly"
      })
    ).rejects.toThrow("già stata invitata");

    // Validazione locale prima della rete
    await expect(
      cloud.inviteEmployee({ displayName: "", email: "non-email", role: "operator" })
    ).rejects.toThrow("nome della dipendente");
  });

  it("disattiva/riattiva/rimuovi dipendente allineano server e SQLite", async () => {
    const [invite] = await cloud.listInvites();

    await cloud.setInviteStatus({ operatorId: invite.operatorId, action: "disable" });
    expect((await cloud.listInvites())[0].status).toBe("disabled");
    expect(
      cloud.listLocalOperators().find((op) => op.id === invite.operatorId)?.status
    ).toBe("inattivo");

    await cloud.setInviteStatus({ operatorId: invite.operatorId, action: "enable" });
    expect((await cloud.listInvites())[0].status).toBe("active");
    expect(
      cloud.listLocalOperators().find((op) => op.id === invite.operatorId)?.status
    ).toBe("attivo");

    await cloud.setInviteStatus({ operatorId: invite.operatorId, action: "remove" });
    expect(await cloud.listInvites()).toEqual([]);
    // Niente fantasma assegnabile in agenda, e il sync non la resuscita
    expect(
      cloud.listLocalOperators().find((op) => op.id === invite.operatorId)
    ).toBeUndefined();
    await cloud.syncNow();
    expect(store.operators.has(invite.operatorId)).toBe(false);
  });

  it("logout: sessione chiusa, coda conservata", async () => {
    insertClient("c-offline", "Maria");
    cloud.enqueue("clients", "c-offline", "upsert");
    const status = cloud.logout();
    expect(status.loggedIn).toBe(false);
    expect(status.pendingCount).toBe(1);
    await expect(cloud.syncNow()).rejects.toThrow("Accedi a Beauty&Souls Cloud");
    await expect(cloud.listInvites()).rejects.toThrow(
      "Accedi da Impostazioni"
    );
    await expect(
      cloud.inviteEmployee({
        displayName: "Maria Rossi",
        email: "maria@esempio.it",
        role: "operator"
      })
    ).rejects.toThrow("Accedi da Impostazioni");
  });
});
