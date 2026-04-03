import { contextBridge, ipcRenderer } from "electron";
import { ImportOptions, ImportSummary } from "../shared/types";

contextBridge.exposeInMainWorld("notionImporter", {
  pickFolder: (): Promise<string | undefined> => ipcRenderer.invoke("app:pick-folder"),
  runImport: (options: ImportOptions): Promise<ImportSummary> => ipcRenderer.invoke("import:run", options),
  onLog: (callback: (event: { level: string; message: string }) => void) => {
    ipcRenderer.on("import:log", (_event, payload) => callback(payload));
  }
});
