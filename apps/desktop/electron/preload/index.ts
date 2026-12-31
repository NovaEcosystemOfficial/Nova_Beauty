/**
 * Preload — bridge renderer → IPC (Client / Appointment / Service / Inventory).
 */
import { contextBridge, ipcRenderer } from "electron";

export type ClientIpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

const APPOINTMENT_CHANNELS = [
  "nb:appointments:list",
  "nb:appointments:get",
  "nb:appointments:create",
  "nb:appointments:update",
  "nb:appointments:delete"
] as const;

const CLIENT_CHANNELS = [
  "nb:clients:list",
  "nb:clients:get",
  "nb:clients:create",
  "nb:clients:update",
  "nb:clients:delete"
] as const;

const SERVICE_CHANNELS = [
  "nb:services:list",
  "nb:services:get",
  "nb:services:create",
  "nb:services:update",
  "nb:services:delete"
] as const;

const INVENTORY_CHANNELS = [
  "nb:inventory:list",
  "nb:inventory:get",
  "nb:inventory:create",
  "nb:inventory:update",
  "nb:inventory:delete",
  "nb:inventory:movements",
  "nb:inventory:move"
] as const;

const SUPPLIER_CHANNELS = [
  "nb:suppliers:list",
  "nb:suppliers:get",
  "nb:suppliers:create",
  "nb:suppliers:update",
  "nb:suppliers:delete"
] as const;

const STUDIO_CHANNELS = ["nb:center:get", "nb:center:update", "nb:sample:load"] as const;

const DIARY_CHANNELS = ["nb:diary:list", "nb:diary:create", "nb:diary:delete"] as const;

const CLOUD_CHANNELS = [
  "nb:cloud:status",
  "nb:cloud:login",
  "nb:cloud:logout",
  "nb:cloud:syncNow",
  "nb:cloud:conflicts",
  "nb:cloud:resolveConflict",
  "nb:cloud:listInvites",
  "nb:cloud:inviteEmployee",
  "nb:cloud:setInviteStatus",
  "nb:cloud:listOperators"
] as const;

const ALLOWED = new Set<string>([
  ...APPOINTMENT_CHANNELS,
  ...CLIENT_CHANNELS,
  ...SERVICE_CHANNELS,
  ...INVENTORY_CHANNELS,
  ...SUPPLIER_CHANNELS,
  ...STUDIO_CHANNELS,
  ...DIARY_CHANNELS,
  ...CLOUD_CHANNELS
]);

const clientsApi = {
  list: (query?: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:clients:list", query ?? {}),
  get: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:clients:get", id),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:clients:create", input),
  update: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:clients:update", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:clients:delete", id)
};

const appointmentsApi = {
  list: (query?: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:appointments:list", query ?? {}),
  get: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:appointments:get", id),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:appointments:create", input),
  update: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:appointments:update", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:appointments:delete", id)
};

const servicesApi = {
  list: (query?: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:services:list", query ?? {}),
  get: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:services:get", id),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:services:create", input),
  update: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:services:update", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:services:delete", id)
};

const inventoryApi = {
  list: (query?: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:list", query ?? {}),
  get: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:get", id),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:create", input),
  update: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:update", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:delete", id),
  movements: (): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:movements"),
  move: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:inventory:move", input)
};

const suppliersApi = {
  list: (query?: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:suppliers:list", query ?? {}),
  get: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:suppliers:get", id),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:suppliers:create", input),
  update: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:suppliers:update", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:suppliers:delete", id)
};

const diaryApi = {
  list: (clientId: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:diary:list", clientId),
  create: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:diary:create", input),
  delete: (id: string): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:diary:delete", id)
};

const studioApi = {
  get: (): Promise<ClientIpcResult<unknown>> => ipcRenderer.invoke("nb:center:get"),
  update: (patch: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:center:update", patch ?? {}),
  loadSample: (): Promise<ClientIpcResult<unknown>> => ipcRenderer.invoke("nb:sample:load")
};

const cloudApi = {
  status: (): Promise<ClientIpcResult<unknown>> => ipcRenderer.invoke("nb:cloud:status"),
  login: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:login", input),
  logout: (): Promise<ClientIpcResult<unknown>> => ipcRenderer.invoke("nb:cloud:logout"),
  syncNow: (): Promise<ClientIpcResult<unknown>> => ipcRenderer.invoke("nb:cloud:syncNow"),
  conflicts: (): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:conflicts"),
  resolveConflict: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:resolveConflict", input),
  listInvites: (): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:listInvites"),
  inviteEmployee: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:inviteEmployee", input),
  setInviteStatus: (input: unknown): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:setInviteStatus", input),
  listOperators: (): Promise<ClientIpcResult<unknown>> =>
    ipcRenderer.invoke("nb:cloud:listOperators")
};

function invokeLocal(channel: string, ...args: unknown[]): Promise<unknown> {
  if (!ALLOWED.has(channel)) {
    return Promise.reject(new Error(`Canale IPC non consentito: ${channel}`));
  }
  return ipcRenderer.invoke(channel, ...args);
}

try {
  contextBridge.exposeInMainWorld("novaBeauty", {
    clients: clientsApi,
    appointments: appointmentsApi,
    services: servicesApi,
    inventory: inventoryApi,
    suppliers: suppliersApi,
    studio: studioApi,
    diary: diaryApi,
    cloud: cloudApi
  });
  contextBridge.exposeInMainWorld("nbLocal", {
    invoke: invokeLocal,
    appointments: appointmentsApi,
    clients: clientsApi,
    services: servicesApi,
    inventory: inventoryApi,
    suppliers: suppliersApi,
    studio: studioApi,
    diary: diaryApi,
    cloud: cloudApi
  });
  console.info("[Beauty&Souls preload] bridge esposto (novaBeauty + nbLocal + studio + diary + cloud)");
} catch (error) {
  console.error("[Beauty&Souls preload] exposeInMainWorld fallito:", error);
}
