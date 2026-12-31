import { app, BrowserWindow, screen, shell } from "electron";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppointmentIpcHandlers } from "./appointmentIpc";
import { registerClientIpcHandlers } from "./clientIpc";
import { registerDiaryIpcHandlers } from "./diaryIpc";
import { registerInventoryIpcHandlers } from "./inventoryIpc";
import { registerServiceIpcHandlers } from "./serviceIpc";
import { registerStudioIpcHandlers } from "./studioIpc";
import { registerSupplierIpcHandlers } from "./supplierIpc";
import { registerCloudIpcHandlers } from "./cloudIpc";
import { CloudSyncService } from "./cloudSync";
import { DataEngine } from "../../src/services/DataEngine";

function mainDir(): string {
  if (typeof import.meta.dirname === "string" && import.meta.dirname.length > 0) {
    return import.meta.dirname;
  }
  return dirname(fileURLToPath(import.meta.url));
}

function resolvePreloadPath(): string {
  const candidates = [
    join(mainDir(), "../preload/index.mjs"),
    join(app.getAppPath(), "out/preload/index.mjs"),
    join(process.cwd(), "out/preload/index.mjs"),
    join(process.cwd(), "apps/desktop/out/preload/index.mjs")
  ];
  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    console.error("[Beauty&Souls] preload non trovato. Candidati:", candidates);
    return candidates[0];
  }
  console.info("[Beauty&Souls] preload:", found);
  return found;
}

/**
 * Avvia SQLite e registra gli IPC.
 * Il database parte vuoto: i dati di esempio si caricano solo da `nb:sample:load`.
 */
function bootstrapLocalDataEngine(): void {
  let engineReady = false;
  try {
    const engine = DataEngine.getInstance();
    const status = engine.start(app.getPath("userData"));
    // Beauty&Souls Cloud: hook repository -> coda di sincronizzazione.
    // Operatori/pacchetti (nessuna scrittura UI) sono coperti dal diff-scan.
    const cloudHooks = CloudSyncService.getInstance().hooks();
    engine.clients.setSyncHooks(cloudHooks.clients);
    engine.appointments.setSyncHooks(cloudHooks.appointments);
    engine.services.setSyncHooks(cloudHooks.services);
    engine.inventory.setSyncHooks(cloudHooks.products);
    engine.suppliers.setSyncHooks(cloudHooks.suppliers);
    CloudSyncService.getInstance().init(app.getPath("userData"));
    engineReady = status.ready;

    if (status.ready) {
      console.info(
        `[Beauty&Souls] DataEngine ready · ${status.tables.length}/${status.expectedTables.length} tables · ${status.dbPath}`
      );
    }
  } catch (error) {
    console.error("[Beauty&Souls] DataEngine init failed:", error);
  }

  try {
    registerClientIpcHandlers();
    registerAppointmentIpcHandlers();
    registerServiceIpcHandlers();
    registerInventoryIpcHandlers();
    registerSupplierIpcHandlers();
    registerStudioIpcHandlers();
    registerDiaryIpcHandlers();
    registerCloudIpcHandlers();
    console.info(
      `[Beauty&Souls] IPC registrato (appointments + clients + services + inventory + suppliers + studio + diary + cloud)` +
        (engineReady ? "" : " · DB non ready: i create restituiranno l'errore repository")
    );
  } catch (error) {
    console.error("[Beauty&Souls] Registrazione IPC fallita:", error);
  }
}

function createWindow(): void {
  const preload = resolvePreloadPath();
  // Finestra adattata all'area utile dello schermo (es. 1536x864):
  // mai più larga/alta del display, bordo destro sempre visibile.
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const mainWindow = new BrowserWindow({
    width: Math.min(1600, workArea.width),
    height: Math.min(900, workArea.height),
    minWidth: Math.min(1200, workArea.width),
    minHeight: Math.min(720, workArea.height),
    center: true,
    show: false,
    title: "Beauty&Souls",
    backgroundColor: "#F7F2F4",
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.webContents.on("preload-error", (_event, preloadPath, error) => {
    console.error("[Beauty&Souls] preload-error:", preloadPath, error);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (
      url.startsWith("https:") ||
      url.startsWith("http:") ||
      url.startsWith("mailto:") ||
      url.startsWith("tel:")
    ) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  const isDev = !app.isPackaged;
  if (isDev && process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadFile(join(mainDir(), "../../renderer/index.html"));
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  mainWindow.on("closed", () => {
    // Let Electron GC collect the window reference.
  });
}

app.whenReady().then(() => {
  bootstrapLocalDataEngine();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    try {
      DataEngine.getInstance().stop();
    } catch {
      /* ignore */
    }
    app.quit();
  }
});
