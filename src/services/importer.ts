import path from "node:path";
import dotenv from "dotenv";
import { promises as fs } from "node:fs";
import crypto from "node:crypto";
import {
  ImportCounters,
  ImportLogEvent,
  ImportOptions,
  ImportRunState,
  ImportSummary,
  MarkdownMetadata,
  NotionDataSourceProperty,
  NotionDataSourceResponse,
  PageRecord,
  UploadedAsset
} from "../shared/types";
import { ensurePageId, toDisplayPath } from "../shared/utils";
import { MANIFEST_FILE_NAME, PROGRESS_LOG_FILE_NAME, RUN_STATE_FILE_NAME, STATE_DIRECTORY_NAME } from "../shared/constants";
import { scanFolderTree } from "./folderScanner";
import { ManifestStore } from "./manifestStore";
import { processMarkdownFile } from "./markdownProcessor";
import { FileUploader } from "./fileUploader";
import { NotionMarkdownClient } from "./notionClient";

dotenv.config();

function normalizePropertyKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

const PUBLICATION_NAME_OVERRIDES: Record<string, string> = {
  "theatlantic.com": "The Atlantic",
  "howtogeek.com": "How-To Geek",
  "nytimes.com": "The New York Times",
  "wsj.com": "The Wall Street Journal",
  "washingtonpost.com": "The Washington Post",
  "newyorker.com": "The New Yorker",
  "bloomberg.com": "Bloomberg",
  "reuters.com": "Reuters",
  "apnews.com": "Associated Press"
};

function titleCaseSegment(value: string): string {
  return value
    .split(/[-_]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1).toLowerCase())
    .join(" ");
}

function publicationFromUrl(urlValue: string): string | undefined {
  try {
    const hostname = new URL(urlValue).hostname.toLowerCase().replace(/^www\./, "");
    if (PUBLICATION_NAME_OVERRIDES[hostname]) {
      return PUBLICATION_NAME_OVERRIDES[hostname];
    }

    const segments = hostname.split(".");
    if (segments.length >= 2) {
      return titleCaseSegment(segments[segments.length - 2]);
    }
  } catch {
    return undefined;
  }

  return undefined;
}

function preferredMetadataKeysForProperty(propertyName: string, propertyType: string): string[] {
  const normalizedPropertyName = normalizePropertyKey(propertyName);
  const aliasesByType: Record<string, string[]> = {
    title: ["title", "name"],
    url: ["url", "link", "sourceurl"],
    date: ["date", "published", "publishdate", "publishedat"],
    rich_text: ["summary", "description", "notes"],
    multi_select: [],
    select: ["status"],
    status: ["status"],
    checkbox: ["published", "featured"],
    number: ["readingtime", "wordcount"]
  };

  const aliasesByPropertyName: Record<string, string[]> = {
    source: ["source", "publication", "publisher", "site", "website", "outlet"],
    author: ["author", "byline", "writer"],
    tags: ["tags"],
    tag: ["tag"],
    category: ["category", "categories"],
    dateadded: ["dateadded"]
  };

  return aliasesByPropertyName[normalizedPropertyName] ?? aliasesByType[propertyType] ?? [];
}

function metadataValueForProperty(
  propertyName: string,
  metadata: MarkdownMetadata,
  propertyType: string
): string | string[] | undefined {
  const normalizedPropertyName = normalizePropertyKey(propertyName);
  const metadataEntries = Object.entries(metadata);
  const directMatch = metadataEntries.find(([key]) => normalizePropertyKey(key) === normalizedPropertyName)?.[1];
  if (directMatch !== undefined) {
    return directMatch;
  }

  for (const alias of preferredMetadataKeysForProperty(propertyName, propertyType)) {
    const match = metadataEntries.find(([key]) => normalizePropertyKey(key) === alias)?.[1];
    if (match !== undefined) {
      return match;
    }
  }

  if (normalizePropertyKey(propertyName) === "source") {
    const urlValue = metadataEntries.find(([key]) => normalizePropertyKey(key) === "url")?.[1];
    if (typeof urlValue === "string") {
      return publicationFromUrl(urlValue);
    }
  }

  return undefined;
}

function asStringArray(value: string | string[]): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => item.trim()).filter(Boolean);
  }

  return value
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function sanitizeSelectableValues(values: string[]): string[] {
  return values.filter((value) => {
    const normalized = value.trim().toLowerCase();
    return normalized !== "save";
  });
}

function asPlainString(value: string | string[]): string {
  return Array.isArray(value) ? value.join(", ") : value;
}

function toRichText(content: string) {
  if (!content.trim()) {
    return [];
  }

  return [
    {
      type: "text",
      text: {
        content: content.trim()
      }
    }
  ];
}

function parseCheckbox(value: string | string[]): boolean | undefined {
  const normalized = asPlainString(value).trim().toLowerCase();
  if (["true", "yes", "1", "on"].includes(normalized)) {
    return true;
  }

  if (["false", "no", "0", "off"].includes(normalized)) {
    return false;
  }

  return undefined;
}

function parseNumberValue(value: string | string[]): number | undefined {
  const parsed = Number.parseFloat(asPlainString(value));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseDateValue(value: string | string[]): { start: string } | undefined {
  const raw = asPlainString(value).trim();
  if (!raw) {
    return undefined;
  }

  return Number.isNaN(Date.parse(raw)) ? undefined : { start: raw };
}

function todayDateValue(): { start: string } {
  return {
    start: new Date().toISOString().slice(0, 10)
  };
}

export function buildPagePropertiesFromMetadata(
  dataSource: NotionDataSourceResponse,
  metadata: MarkdownMetadata,
  title: string,
  onSkip?: (message: string) => void
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};

  for (const [propertyName, propertySchema] of Object.entries(dataSource.properties)) {
    const typedProperty = propertySchema as NotionDataSourceProperty;
    const metadataValue = metadataValueForProperty(propertyName, metadata, typedProperty.type);

    if (typedProperty.type === "title") {
      properties[propertyName] = {
        title: toRichText(typeof metadataValue === "undefined" ? title : asPlainString(metadataValue))
      };
      continue;
    }

    if (typedProperty.type === "date" && normalizePropertyKey(propertyName) === "dateadded" && typeof metadataValue === "undefined") {
      properties[propertyName] = { date: todayDateValue() };
      continue;
    }

    if (typeof metadataValue === "undefined") {
      continue;
    }

    switch (typedProperty.type) {
      case "rich_text":
        properties[propertyName] = { rich_text: toRichText(asPlainString(metadataValue)) };
        break;
      case "url":
        properties[propertyName] = { url: asPlainString(metadataValue).trim() || null };
        break;
      case "email":
        properties[propertyName] = { email: asPlainString(metadataValue).trim() || null };
        break;
      case "phone_number":
        properties[propertyName] = { phone_number: asPlainString(metadataValue).trim() || null };
        break;
      case "number": {
        const parsed = parseNumberValue(metadataValue);
        if (typeof parsed === "number") {
          properties[propertyName] = { number: parsed };
        } else {
          onSkip?.(`Skipping property ${propertyName}: could not parse number from metadata.`);
        }
        break;
      }
      case "checkbox": {
        const parsed = parseCheckbox(metadataValue);
        if (typeof parsed === "boolean") {
          properties[propertyName] = { checkbox: parsed };
        } else {
          onSkip?.(`Skipping property ${propertyName}: could not parse checkbox value from metadata.`);
        }
        break;
      }
      case "date": {
        const parsed = parseDateValue(metadataValue);
        if (parsed) {
          properties[propertyName] = { date: parsed };
        } else {
          onSkip?.(`Skipping property ${propertyName}: could not parse date from metadata.`);
        }
        break;
      }
      case "select":
        {
          const values = sanitizeSelectableValues(asStringArray(metadataValue));
          if (values.length) {
            properties[propertyName] = { select: { name: values[0] } };
          }
        }
        break;
      case "multi_select":
        {
          const values = sanitizeSelectableValues(asStringArray(metadataValue));
          if (values.length) {
            properties[propertyName] = {
              multi_select: values.map((name) => ({ name }))
            };
          }
        }
        break;
      case "status":
        {
          const values = sanitizeSelectableValues(asStringArray(metadataValue));
          if (values.length) {
            properties[propertyName] = { status: { name: values[0] } };
          }
        }
        break;
      default:
        onSkip?.(`Skipping unsupported metadata mapping for property ${propertyName} (${typedProperty.type}).`);
        break;
    }
  }

  return properties;
}

export function buildFilePropertiesFromAsset(
  dataSource: NotionDataSourceResponse,
  asset?: UploadedAsset
): Record<string, unknown> {
  if (!asset?.fileUploadId) {
    return {};
  }

  const properties: Record<string, unknown> = {};

  for (const [propertyName, propertySchema] of Object.entries(dataSource.properties)) {
    const typedProperty = propertySchema as NotionDataSourceProperty;
    if (typedProperty.type !== "files") {
      continue;
    }

    const normalized = normalizePropertyKey(propertyName);
    if (!["coverimage", "cover", "image", "thumbnail", "heroimage"].includes(normalized)) {
      continue;
    }

    properties[propertyName] = {
      files: [
        {
          type: "file_upload",
          file_upload: {
            id: asset.fileUploadId
          },
          name: asset.fileName
        }
      ]
    };
  }

  return properties;
}

function buildPageRecord(
  localPath: string,
  notionPageId: string,
  parentLocalPath: string | null,
  kind: "folder" | "markdown",
  contentHash: string,
  title: string
): PageRecord {
  return {
    localPath,
    notionPageId,
    parentLocalPath,
    kind,
    contentHash,
    title,
    lastImportedAt: new Date().toISOString()
  };
}

class ProgressTracker {
  private readonly startedAt = new Date().toISOString();

  public constructor(
    private readonly rootDir: string,
    private readonly counters: ImportCounters,
    private readonly progressLogPath?: string,
    private readonly runStatePath?: string
  ) {}

  public async log(level: ImportLogEvent["level"], message: string, currentStage: string, currentItem?: string): Promise<void> {
    const timestamp = new Date().toISOString();
    if (this.progressLogPath) {
      await fs.appendFile(this.progressLogPath, `${timestamp} [${level.toUpperCase()}] ${message}\n`, "utf8");
    }

    if (this.runStatePath) {
      const state: ImportRunState = {
        startedAt: this.startedAt,
        updatedAt: timestamp,
        status: "running",
        rootDir: this.rootDir,
        currentStage,
        currentItem,
        counters: { ...this.counters },
        lastMessage: message
      };
      await fs.writeFile(this.runStatePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    }
  }

  public async finish(status: "completed" | "failed", message: string, currentStage: string): Promise<void> {
    const timestamp = new Date().toISOString();
    if (this.progressLogPath) {
      await fs.appendFile(this.progressLogPath, `${timestamp} [${status.toUpperCase()}] ${message}\n`, "utf8");
    }

    if (this.runStatePath) {
      const state: ImportRunState = {
        startedAt: this.startedAt,
        updatedAt: timestamp,
        status,
        rootDir: this.rootDir,
        currentStage,
        counters: { ...this.counters },
        lastMessage: message
      };
      await fs.writeFile(this.runStatePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    }
  }
}

function buildStateFilePaths(rootDir: string, options: ImportOptions) {
  if (options.manifestPath || options.progressLogPath || options.runStatePath) {
    return {
      manifestPath: options.manifestPath ?? path.join(rootDir, MANIFEST_FILE_NAME),
      progressLogPath: options.progressLogPath ?? path.join(rootDir, PROGRESS_LOG_FILE_NAME),
      runStatePath: options.runStatePath ?? path.join(rootDir, RUN_STATE_FILE_NAME)
    };
  }

  const rootHash = crypto.createHash("sha1").update(rootDir).digest("hex").slice(0, 12);
  const rootName = path.basename(rootDir) || "root";
  const safeRootName = rootName.replace(/[^a-zA-Z0-9._-]+/g, "_");
  const stateDir = path.join(process.cwd(), STATE_DIRECTORY_NAME, `${safeRootName}-${rootHash}`);

  return {
    manifestPath: path.join(stateDir, MANIFEST_FILE_NAME),
    progressLogPath: path.join(stateDir, PROGRESS_LOG_FILE_NAME),
    runStatePath: path.join(stateDir, RUN_STATE_FILE_NAME)
  };
}

async function writePageContentInOrder(
  notion: NotionMarkdownClient,
  pageId: string,
  processed: Awaited<ReturnType<typeof processMarkdownFile>>,
  replaceExisting = false
): Promise<void> {
  const hasInlineAssets = processed.uploadedAssets.length > 0;

  if (!hasInlineAssets) {
    if (replaceExisting) {
      await notion.replacePageMarkdown(pageId, processed.rewrittenMarkdown, true);
    } else {
      await notion.appendPageMarkdown(pageId, processed.rewrittenMarkdown);
    }
    return;
  }

  if (replaceExisting) {
    await notion.replacePageMarkdown(pageId, "", true);
  }

  for (const part of processed.orderedContent) {
    if (part.kind === "markdown") {
      await notion.appendPageMarkdown(pageId, part.markdown);
      continue;
    }

    await notion.appendUploadedAssets(pageId, [part.asset]);
  }
}

async function clearPriorState(statePaths: {
  manifestPath: string;
  progressLogPath?: string;
  runStatePath?: string;
}): Promise<void> {
  const targets = [statePaths.manifestPath, statePaths.progressLogPath, statePaths.runStatePath].filter(
    (value): value is string => Boolean(value)
  );

  await Promise.all(
    targets.map(async (targetPath) => {
      try {
        await fs.rm(targetPath, { force: true });
      } catch {
        // Ignore missing files so fresh runs stay simple.
      }
    })
  );
}

export async function runImport(
  options: ImportOptions,
  onLog?: (event: ImportLogEvent) => void
): Promise<ImportSummary> {
  const rootDir = path.resolve(options.rootDir);
  const dataSourceId = ensurePageId(options.parentPageId);
  const apiKey = options.apiKey?.trim() || process.env.NOTION_API_KEY;
  const statePaths = buildStateFilePaths(rootDir, options);
  const progressLogPath = statePaths.progressLogPath;
  const runStatePath = statePaths.runStatePath;

  if (!apiKey) {
    throw new Error("Missing NOTION_API_KEY. Set it in the environment or provide it in the app.");
  }

  const counters = {
    created: 0,
    updated: 0,
    skipped: 0,
    dryRun: 0,
    failed: 0
  };
  const tracker = new ProgressTracker(rootDir, counters, progressLogPath, runStatePath);
  const emit = async (
    level: ImportLogEvent["level"],
    message: string,
    currentStage = "general",
    currentItem?: string
  ) => {
    onLog?.({ level, message });
    await tracker.log(level, message, currentStage, currentItem);
  };
  await fs.mkdir(path.dirname(statePaths.manifestPath), { recursive: true });
  const manifestStore = new ManifestStore(rootDir, statePaths.manifestPath);
  const pageIdsByLocalPath: Record<string, string> = {};
  const dryRun = options.dryRun ?? false;
  const reuseState = options.reuseState ?? false;
  const notion = new NotionMarkdownClient(apiKey, (message) => {
    onLog?.({ level: "info", message });
  });

  try {
    if (!reuseState) {
      await clearPriorState(statePaths);
    }
    await manifestStore.load();
    if (!reuseState) {
      await emit("info", "Starting fresh run and clearing prior import state", "setup", rootDir);
    }

    const tree = await scanFolderTree(rootDir);
    await emit("info", `Scanning ${rootDir}`, "scan", rootDir);
    if (!dryRun) {
      await emit("info", "Validating access to the target Notion data source", "validate", dataSourceId);
    }
    const dataSource = await notion.verifyDataSourceAccess(dataSourceId);
    await emit("info", `Connected to data source ${dataSource.id}`, "validate", dataSourceId);
    if (tree.foldersInOrder.some((folder) => folder.relativePath !== ".")) {
      await emit(
        "info",
        "Folder hierarchy is being used for file discovery only; markdown files will be created as database rows.",
        "scan",
        rootDir
      );
    }

    const uploader = new FileUploader(
      notion.sdk,
      rootDir,
      manifestStore,
      (message) => {
        onLog?.({ level: "info", message });
        void tracker.log("info", message, "asset");
      },
      dryRun,
      dryRun ? undefined : async () => manifestStore.save()
    );

    for (const markdownFile of tree.markdownFilesInOrder) {
    const localPath = markdownFile.relativePath;
    const existing = manifestStore.getPage(localPath);

    try {
      await emit("info", `Processing markdown ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "markdown", localPath);
      const processed = await processMarkdownFile(
        markdownFile.absolutePath,
        markdownFile.baseName,
        uploader,
        (message) => emit("warn", message)
      );
      const pageProperties = buildPagePropertiesFromMetadata(dataSource, processed.metadata, processed.title, (message) => {
        void emit("warn", `${toDisplayPath(rootDir, markdownFile.absolutePath)}: ${message}`, "metadata", localPath);
      });
      const fileProperties = buildFilePropertiesFromAsset(dataSource, processed.coverImageAsset);
      const combinedProperties = {
        ...pageProperties,
        ...fileProperties
      };

      if (existing?.contentHash === processed.contentHash && existing.title === processed.title) {
        pageIdsByLocalPath[localPath] = existing.notionPageId;
        counters.skipped += 1;
        await emit(
          "info",
          `Skipping unchanged markdown ${toDisplayPath(rootDir, markdownFile.absolutePath)}`,
          "markdown",
          localPath
        );
        continue;
      }

      if (dryRun) {
        pageIdsByLocalPath[localPath] = existing?.notionPageId ?? `dry-run-markdown-${localPath}`;
        counters.dryRun += 1;
        await emit(
          "info",
          `${existing ? "DRY RUN: would update" : "DRY RUN: would create"} page ${toDisplayPath(
            rootDir,
            markdownFile.absolutePath
          )}`,
          "markdown",
          localPath
        );
        continue;
      }

      if (existing) {
        await emit("info", `Updating database row properties for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "properties", localPath);
        await notion.updatePageProperties(existing.notionPageId, combinedProperties);
        if (processed.coverImageAsset?.fileUploadId) {
          await emit("info", `Setting page cover for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "cover", localPath);
          await notion.updatePageCover(existing.notionPageId, processed.coverImageAsset.fileUploadId);
        } else {
          await emit("info", `No usable cover image found for ${toDisplayPath(rootDir, markdownFile.absolutePath)}; skipping cover`, "cover", localPath);
        }
        await emit("info", `Replacing markdown body for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "markdown", localPath);
        await writePageContentInOrder(notion, existing.notionPageId, processed, true);
        pageIdsByLocalPath[localPath] = existing.notionPageId;
        counters.updated += 1;
        await emit("info", `Updated page ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "markdown", localPath);
        manifestStore.upsertPage(
          buildPageRecord(
            localPath,
            existing.notionPageId,
            markdownFile.parentRelativePath,
            "markdown",
            processed.contentHash,
            processed.title
          )
        );
        await manifestStore.save();
      } else {
        await emit("info", `Creating database row for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "create", localPath);
        const created = await notion.createDataSourcePageWithTemplate(
          dataSourceId,
          combinedProperties,
          Intl.DateTimeFormat().resolvedOptions().timeZone
        );
        pageIdsByLocalPath[localPath] = created.id;
        manifestStore.upsertPage(
          buildPageRecord(localPath, created.id, markdownFile.parentRelativePath, "markdown", `pending:${processed.contentHash}`, processed.title)
        );
        await manifestStore.save();
        if (processed.coverImageAsset?.fileUploadId) {
          await emit("info", `Setting page cover for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "cover", localPath);
          await notion.updatePageCover(created.id, processed.coverImageAsset.fileUploadId);
        } else {
          await emit("info", `No usable cover image found for ${toDisplayPath(rootDir, markdownFile.absolutePath)}; skipping cover`, "cover", localPath);
        }
        await emit("info", `Replacing markdown body for ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "markdown", localPath);
        await writePageContentInOrder(notion, created.id, processed, true);
        pageIdsByLocalPath[localPath] = created.id;
        counters.created += 1;
        await emit("info", `Created database row ${toDisplayPath(rootDir, markdownFile.absolutePath)}`, "markdown", localPath);
        manifestStore.upsertPage(
          buildPageRecord(
            localPath,
            created.id,
            markdownFile.parentRelativePath,
            "markdown",
            processed.contentHash,
            processed.title
          )
        );
        await manifestStore.save();
      }
    } catch (error) {
      counters.failed += 1;
      await emit("error", `Failed to import ${localPath}: ${(error as Error).message}`, "markdown", localPath);
    }
    }

    if (!dryRun) {
      await manifestStore.save();
    }

    await tracker.finish("completed", "Import finished", "complete");

    return {
      rootDir,
      manifestPath: manifestStore.manifestPath,
      progressLogPath,
      runStatePath,
      counters,
      pageIdsByLocalPath
    };
  } catch (error) {
    await tracker.finish("failed", (error as Error).message, "failed");
    throw error;
  }
}
