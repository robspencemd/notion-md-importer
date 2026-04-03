#!/usr/bin/env node
import { Command } from "commander";
import { runImport } from "../services/importer";

function ignoreBrokenPipe(stream: NodeJS.WritableStream): void {
  stream.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code === "EPIPE") {
      process.exit(0);
    }

    throw error;
  });
}

ignoreBrokenPipe(process.stdout);
ignoreBrokenPipe(process.stderr);

const program = new Command();

program.name("notion-md-importer").description("Import a local Markdown folder tree into Notion.");

program
  .command("import")
  .requiredOption("--root <path>", "Root folder containing Markdown content")
  .option("--data-source <id>", "Target Notion data source ID")
  .option("--parent-page <pageId>", "Legacy alias for --data-source")
  .option("--api-key <key>", "Override NOTION_API_KEY from the environment")
  .option("--manifest <path>", "Custom manifest path")
  .option("--dry-run", "Preview actions without writing to Notion")
  .option("--reuse-state", "Reuse the previous manifest and upload cache instead of starting fresh")
  .action(async (options) => {
    const dataSourceId = options.dataSource ?? options.parentPage;
    if (!dataSourceId) {
      throw new Error("A target Notion data source ID is required. Use --data-source <id>.");
    }

    const summary = await runImport(
      {
        rootDir: options.root,
        parentPageId: dataSourceId,
        apiKey: options.apiKey,
        manifestPath: options.manifest,
        dryRun: options.dryRun,
        reuseState: options.reuseState
      },
      (event) => {
        const prefix = event.level.toUpperCase().padEnd(5);
        const timestamp = new Date().toISOString();
        process.stdout.write(`${timestamp} [${prefix}] ${event.message}\n`);
      }
    );

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  });

program.parseAsync(process.argv).catch((error) => {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
});
