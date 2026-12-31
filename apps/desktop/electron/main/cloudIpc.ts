/**
 * IPC Beauty&Souls Cloud (main process).
 * Il renderer non riceve mai token: solo stato, conteggi e conflitti.
 */
import { ipcMain } from "electron";
import { CloudError, CloudSyncService } from "./cloudSync";
import type { CloudEntity } from "../../src/cloud/types";

const CHANNELS = {
  status: "nb:cloud:status",
  login: "nb:cloud:login",
  logout: "nb:cloud:logout",
  syncNow: "nb:cloud:syncNow",
  conflicts: "nb:cloud:conflicts",
  resolveConflict: "nb:cloud:resolveConflict",
  listInvites: "nb:cloud:listInvites",
  inviteEmployee: "nb:cloud:inviteEmployee",
  setInviteStatus: "nb:cloud:setInviteStatus",
  listOperators: "nb:cloud:listOperators"
} as const;

type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

async function wrap<T>(fn: () => Promise<T> | T): Promise<IpcResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof CloudError) {
      return { ok: false, code: error.code, message: error.message };
    }
    console.error("[Beauty&Souls Cloud] IPC error:", error);
    return {
      ok: false,
      code: "UNKNOWN",
      message:
        error instanceof Error
          ? error.message
          : "Operazione non riuscita. Riprova tra qualche istante."
    };
  }
}

export function registerCloudIpcHandlers(): void {
  const cloud = CloudSyncService.getInstance();

  for (const channel of Object.values(CHANNELS)) {
    ipcMain.removeHandler(channel);
  }

  ipcMain.handle(CHANNELS.status, () => wrap(() => cloud.status()));

  ipcMain.handle(
    CHANNELS.login,
    (_evt, input: { email?: string; password?: string; baseUrl?: string } = {}) =>
      wrap(() =>
        cloud.login(input.email ?? "", input.password ?? "", input.baseUrl)
      )
  );

  ipcMain.handle(CHANNELS.logout, () => wrap(() => cloud.logout()));

  ipcMain.handle(CHANNELS.syncNow, () =>
    wrap(async () => {
      const summary = await cloud.syncNow();
      return { summary, status: cloud.status() };
    })
  );

  ipcMain.handle(CHANNELS.conflicts, () => wrap(() => cloud.conflicts()));

  ipcMain.handle(
    CHANNELS.resolveConflict,
    (
      _evt,
      input: { entity?: string; id?: string; choice?: string } = {}
    ) =>
      wrap(() => {
        const choice = input.choice === "cloud" ? "cloud" : "local";
        return cloud.resolveConflict(
          (input.entity ?? "") as CloudEntity,
          input.id ?? "",
          choice
        );
      })
  );

  ipcMain.handle(CHANNELS.listInvites, () => wrap(() => cloud.listInvites()));

  ipcMain.handle(
    CHANNELS.inviteEmployee,
    (
      _evt,
      input: {
        displayName?: string;
        email?: string;
        role?: string;
        operatorId?: string;
      } = {}
    ) =>
      wrap(() =>
        cloud.inviteEmployee({
          displayName: input.displayName ?? "",
          email: input.email ?? "",
          role: input.role === "readonly" ? "readonly" : "operator",
          ...(input.operatorId ? { operatorId: input.operatorId } : {})
        })
      )
  );

  ipcMain.handle(
    CHANNELS.setInviteStatus,
    (_evt, input: { operatorId?: string; action?: string } = {}) =>
      wrap(() =>
        cloud.setInviteStatus({
          operatorId: input.operatorId ?? "",
          // Azione non riconosciuta: la valida il main (errore chiaro, niente default).
          action: input.action as "disable" | "enable" | "remove"
        })
      )
  );

  ipcMain.handle(CHANNELS.listOperators, () =>
    wrap(() => cloud.listLocalOperators())
  );
}

export { CHANNELS as CLOUD_IPC_CHANNELS };
