export type ImportMode = "folder" | "markdown";

export interface ImportOptions {
  rootDir: string;
  parentPageId: string;
  apiKey?: string;
  dryRun?: boolean;
  reuseState?: boolean;
  manifestPath?: string;
  progressLogPath?: string;
  runStatePath?: string;
  skipRootPage?: boolean;
}

export interface FolderNode {
  kind: "folder";
  absolutePath: string;
  relativePath: string;
  name: string;
  children: FolderNode[];
  markdownFiles: MarkdownNode[];
}

export interface MarkdownNode {
  kind: "markdown";
  absolutePath: string;
  relativePath: string;
  parentRelativePath: string;
  fileName: string;
  baseName: string;
}

export interface ScannedTree {
  root: FolderNode;
  foldersInOrder: FolderNode[];
  markdownFilesInOrder: MarkdownNode[];
}

export interface AssetRecord {
  hash: string;
  absolutePath: string;
  relativeToRoot: string;
  fileName: string;
  fileUploadId: string;
  lastUploadedAt: string;
  contentType?: string;
}

export interface PageRecord {
  localPath: string;
  kind: ImportMode;
  notionPageId: string;
  parentLocalPath: string | null;
  contentHash: string;
  title: string;
  lastImportedAt: string;
}

export interface ImportManifest {
  version: 1;
  rootDir: string;
  pages: Record<string, PageRecord>;
  assets: Record<string, AssetRecord>;
}

export interface UploadedAsset {
  absolutePath: string;
  relativeToRoot: string;
  hash: string;
  fileName: string;
  fileUploadId: string;
  contentType?: string;
  notionBlockType: "image" | "file" | "pdf";
  altText?: string;
}

export type MarkdownMetadataValue = string | string[];
export type MarkdownMetadata = Record<string, MarkdownMetadataValue>;

export interface ProcessedMarkdown {
  title: string;
  metadata: MarkdownMetadata;
  rewrittenMarkdown: string;
  sourceMarkdown: string;
  contentHash: string;
  uploadedAssets: UploadedAsset[];
  orderedContent: OrderedContentPart[];
  firstImageAsset?: UploadedAsset;
  coverImageAsset?: UploadedAsset;
}

export type OrderedContentPart =
  | {
      kind: "markdown";
      markdown: string;
    }
  | {
      kind: "asset";
      asset: UploadedAsset;
    };

export interface ImportCounters {
  created: number;
  updated: number;
  skipped: number;
  dryRun: number;
  failed: number;
}

export interface ImportLogEvent {
  level: "info" | "warn" | "error";
  message: string;
}

export interface ImportSummary {
  rootDir: string;
  manifestPath: string;
  progressLogPath?: string;
  runStatePath?: string;
  counters: ImportCounters;
  pageIdsByLocalPath: Record<string, string>;
}

export interface NotionPageResponse {
  id: string;
  last_edited_time?: string;
}

export interface NotionDataSourceProperty {
  id?: string;
  name?: string;
  type: string;
  [key: string]: unknown;
}

export interface NotionDataSourceResponse {
  id: string;
  properties: Record<string, NotionDataSourceProperty>;
}

export interface FileReference {
  raw: string;
  originalUrl: string;
  absolutePath: string;
  altText?: string;
  notionBlockType: "image" | "file" | "pdf";
  sourceType?: "local" | "remote";
}

export interface ImportRunState {
  startedAt: string;
  updatedAt: string;
  status: "running" | "completed" | "failed";
  rootDir: string;
  currentStage: string;
  currentItem?: string;
  counters: ImportCounters;
  lastMessage: string;
}
