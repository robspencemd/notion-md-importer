import path from "node:path";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import Store from "electron-store";
import { ImportOptions } from "../shared/types";
import { APP_NAME } from "../shared/constants";
import { runImport } from "../services/importer";

type AppSettings = {
  apiKey?: string;
  parentPageId?: string;
  rootDir?: string;
  useEnvVar?: boolean;
};

const store = new Store<AppSettings>({
  name: "notion-md-importer-settings"
});

let mainWindow: BrowserWindow | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 980,
    height: 760,
    title: APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  void mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("app:pick-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow!, {
    properties: ["openDirectory"]
  });

  if (result.canceled) {
    return undefined;
  }

  const selected = result.filePaths[0];
  store.set("rootDir", selected);
  return selected;
});

ipcMain.handle("import:run", async (_event, options: ImportOptions) => {
  store.set("rootDir", options.rootDir);
  store.set("parentPageId", options.parentPageId);
  if (options.apiKey) {
    store.set("apiKey", options.apiKey);
    store.set("useEnvVar", false);
  }

  return runImport(options, (logEvent) => {
    mainWindow?.webContents.send("import:log", logEvent);
  });
});
