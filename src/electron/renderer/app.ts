declare global {
  interface Window {
    notionImporter: {
      pickFolder: () => Promise<string | undefined>;
      runImport: (options: {
        rootDir: string;
        parentPageId: string;
        apiKey?: string;
        dryRun?: boolean;
        reuseState?: boolean;
      }) => Promise<unknown>;
      onLog: (callback: (event: { level: string; message: string }) => void) => void;
    };
  }
}

const rootDirInput = document.getElementById("rootDir") as HTMLInputElement;
const parentPageIdInput = document.getElementById("parentPageId") as HTMLInputElement;
const apiKeyInput = document.getElementById("apiKey") as HTMLInputElement;
const dryRunInput = document.getElementById("dryRun") as HTMLInputElement;
const reuseStateInput = document.getElementById("reuseState") as HTMLInputElement;
const logOutput = document.getElementById("logOutput") as HTMLPreElement;
const summaryOutput = document.getElementById("summaryOutput") as HTMLPreElement;
const statusBadge = document.getElementById("statusBadge") as HTMLSpanElement;
const pickFolderButton = document.getElementById("pickFolder") as HTMLButtonElement;
const runImportButton = document.getElementById("runImport") as HTMLButtonElement;

function appendLog(line: string): void {
  logOutput.textContent += `${line}\n`;
  logOutput.scrollTop = logOutput.scrollHeight;
}

function setStatus(label: string): void {
  statusBadge.textContent = label;
}

pickFolderButton.addEventListener("click", async () => {
  const selected = await window.notionImporter.pickFolder();
  if (selected) {
    rootDirInput.value = selected;
  }
});

runImportButton.addEventListener("click", async () => {
  logOutput.textContent = "";
  summaryOutput.textContent = "Running import...";
  setStatus("Running");
  runImportButton.disabled = true;

  try {
    const summary = await window.notionImporter.runImport({
      rootDir: rootDirInput.value,
      parentPageId: parentPageIdInput.value,
      apiKey: apiKeyInput.value || undefined,
      dryRun: dryRunInput.checked,
      reuseState: reuseStateInput.checked
    });

    summaryOutput.textContent = JSON.stringify(summary, null, 2);
    setStatus("Completed");
  } catch (error) {
    appendLog(`[ERROR] ${(error as Error).message}`);
    summaryOutput.textContent = (error as Error).message;
    setStatus("Failed");
  } finally {
    runImportButton.disabled = false;
  }
});

window.notionImporter.onLog((event) => {
  appendLog(`[${event.level.toUpperCase()}] ${event.message}`);
});

export {};
