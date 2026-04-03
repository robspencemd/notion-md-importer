import path from "node:path";
import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import mime from "mime-types";
import { Client } from "@notionhq/client";
import { AssetRecord, UploadedAsset } from "../shared/types";
import { hashFile, normalizeForManifest } from "../shared/utils";
import { MAX_INLINE_FILE_SIZE_BYTES } from "../shared/constants";
import { ManifestStore } from "./manifestStore";

export class FileUploader {
  private readonly fallbackPathCache = new Map<string, string | null>();

  public constructor(
    private readonly notionSdk: Client,
    private readonly rootDir: string,
    private readonly manifestStore: ManifestStore,
    private readonly logger: (message: string) => void,
    private readonly dryRun = false,
    private readonly onManifestChanged?: () => Promise<void>
  ) {}

  public async uploadIfNeeded(
    absolutePath: string,
    preferredType?: "image" | "file" | "pdf",
    altText?: string
  ): Promise<UploadedAsset> {
    const resolvedPath = await this.resolveExistingPath(absolutePath);
    const fileHash = await hashFile(resolvedPath);
    const cached = this.manifestStore.getAsset(fileHash);
    const fileName = path.basename(resolvedPath);
    const relativeToRoot = normalizeForManifest(path.relative(this.rootDir, resolvedPath));
    const contentType = mime.lookup(fileName) || undefined;
    const notionBlockType = preferredType ?? this.detectBlockType(contentType, fileName);

    if (cached) {
      return {
        absolutePath: resolvedPath,
        relativeToRoot,
        hash: fileHash,
        fileName,
        fileUploadId: cached.fileUploadId,
        contentType: cached.contentType,
        notionBlockType,
        altText
      };
    }

    const stats = await fs.stat(resolvedPath);
    if (stats.size > MAX_INLINE_FILE_SIZE_BYTES) {
      throw new Error(`File exceeds the small upload limit of 20 MB: ${absolutePath}`);
    }

    if (this.dryRun) {
      this.logger(`DRY RUN: would upload asset ${relativeToRoot}`);
      return {
        absolutePath: resolvedPath,
        relativeToRoot,
        hash: fileHash,
        fileName,
        fileUploadId: `dry-run-${fileHash.slice(0, 12)}`,
        contentType: contentType || undefined,
        notionBlockType,
        altText
      };
    }

    const buffer = await fs.readFile(resolvedPath);
    const blob = new Blob([buffer], {
      type: contentType || "application/octet-stream"
    });

    this.logger(`Uploading asset ${relativeToRoot}`);
    const created = await this.withRetries(
      () =>
        this.withTimeout(
          this.notionSdk.fileUploads.create({
            mode: "single_part",
            filename: fileName,
            content_type: contentType || "application/octet-stream"
          }),
          30000,
          `Timed out creating upload session for ${relativeToRoot}`
        ),
      `create upload session for ${relativeToRoot}`
    );

    const uploaded = await this.withRetries(
      () =>
        this.withTimeout(
          this.notionSdk.fileUploads.send({
            file_upload_id: created.id,
            file: {
              filename: fileName,
              data: blob
            }
          }),
          120000,
          `Timed out sending uploaded file for ${relativeToRoot}`
        ),
      `send upload for ${relativeToRoot}`
    );

    const record: AssetRecord = {
      hash: fileHash,
      absolutePath: resolvedPath,
      relativeToRoot,
      fileName,
      fileUploadId: uploaded.id,
      lastUploadedAt: new Date().toISOString(),
      contentType: contentType || undefined
    };

    this.manifestStore.upsertAsset(record);
    await this.onManifestChanged?.();

    return {
      absolutePath: resolvedPath,
      relativeToRoot,
      hash: fileHash,
      fileName,
      fileUploadId: uploaded.id,
      contentType: contentType || undefined,
      notionBlockType,
      altText
    };
  }

  public async uploadRemoteIfNeeded(
    remoteUrl: string,
    preferredType: "image" | "file" | "pdf" = "image",
    altText?: string
  ): Promise<UploadedAsset> {
    const normalizedUrl = remoteUrl.trim();

    if (this.dryRun) {
      this.logger(`DRY RUN: would download and upload remote asset ${normalizedUrl}`);
      const dryHash = Buffer.from(normalizedUrl).toString("base64").slice(0, 24);
      return {
        absolutePath: normalizedUrl,
        relativeToRoot: normalizedUrl,
        hash: dryHash,
        fileName: this.fileNameFromUrl(normalizedUrl),
        fileUploadId: `dry-run-remote-${dryHash}`,
        contentType: undefined,
        notionBlockType: preferredType,
        altText
      };
    }

    const response = await this.withRetries(
      () =>
        this.withTimeout(
          fetch(normalizedUrl, {
            redirect: "follow",
            headers: {
              "User-Agent": "notion-md-importer/0.1.0"
            }
          }),
          30000,
          `Timed out downloading remote asset ${normalizedUrl}`
        ),
      `download remote asset ${normalizedUrl}`
    );

    if (!response.ok) {
      throw new Error(`Failed to download remote asset ${normalizedUrl}: HTTP ${response.status}`);
    }

    const contentTypeHeader = response.headers.get("content-type") || undefined;
    const arrayBuffer = await this.withTimeout(
      response.arrayBuffer(),
      120000,
      `Timed out reading remote asset body ${normalizedUrl}`
    );
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length > MAX_INLINE_FILE_SIZE_BYTES) {
      throw new Error(`Remote file exceeds the small upload limit of 20 MB: ${normalizedUrl}`);
    }

    const fileHash = this.hashBuffer(buffer);
    const cached = this.manifestStore.getAsset(fileHash);
    const fileName = this.fileNameFromUrl(normalizedUrl, contentTypeHeader);
    const contentType = mime.lookup(fileName) || contentTypeHeader || undefined;
    const notionBlockType = preferredType ?? this.detectBlockType(contentType, fileName);

    if (cached) {
      return {
        absolutePath: normalizedUrl,
        relativeToRoot: normalizedUrl,
        hash: fileHash,
        fileName,
        fileUploadId: cached.fileUploadId,
        contentType: cached.contentType,
        notionBlockType,
        altText
      };
    }

    const blob = new Blob([buffer], {
      type: typeof contentType === "string" ? contentType : "application/octet-stream"
    });

    this.logger(`Downloading and uploading remote asset ${normalizedUrl}`);
    const created = await this.withRetries(
      () =>
        this.withTimeout(
          this.notionSdk.fileUploads.create({
            mode: "single_part",
            filename: fileName,
            content_type: typeof contentType === "string" ? contentType : "application/octet-stream"
          }),
          30000,
          `Timed out creating upload session for ${normalizedUrl}`
        ),
      `create upload session for ${normalizedUrl}`
    );

    const uploaded = await this.withRetries(
      () =>
        this.withTimeout(
          this.notionSdk.fileUploads.send({
            file_upload_id: created.id,
            file: {
              filename: fileName,
              data: blob
            }
          }),
          120000,
          `Timed out sending uploaded file for ${normalizedUrl}`
        ),
      `send upload for ${normalizedUrl}`
    );

    const record: AssetRecord = {
      hash: fileHash,
      absolutePath: normalizedUrl,
      relativeToRoot: normalizedUrl,
      fileName,
      fileUploadId: uploaded.id,
      lastUploadedAt: new Date().toISOString(),
      contentType: typeof contentType === "string" ? contentType : undefined
    };

    this.manifestStore.upsertAsset(record);
    await this.onManifestChanged?.();

    return {
      absolutePath: normalizedUrl,
      relativeToRoot: normalizedUrl,
      hash: fileHash,
      fileName,
      fileUploadId: uploaded.id,
      contentType: typeof contentType === "string" ? contentType : undefined,
      notionBlockType,
      altText
    };
  }

  private detectBlockType(contentType: string | false | undefined, fileName: string): "image" | "file" | "pdf" {
    const extension = path.extname(fileName).toLowerCase();
    if (extension === ".pdf") {
      return "pdf";
    }

    if (typeof contentType === "string" && contentType.startsWith("image/")) {
      return "image";
    }

    return "file";
  }

  private async resolveExistingPath(requestedPath: string): Promise<string> {
    try {
      await fs.access(requestedPath);
      return requestedPath;
    } catch {
      const fileName = path.basename(requestedPath);
      const cacheKey = fileName.toLowerCase();
      if (this.fallbackPathCache.has(cacheKey)) {
        const cached = this.fallbackPathCache.get(cacheKey);
        if (!cached) {
          throw new Error(`Could not find referenced local file: ${requestedPath}`);
        }

        this.logger(`Resolved missing asset ${requestedPath} -> ${cached}`);
        return cached;
      }

      const matches = await this.findByFileName(this.rootDir, fileName);
      if (matches.length >= 1) {
        const best = this.chooseBestCandidate(requestedPath, matches);
        if (best) {
          this.fallbackPathCache.set(cacheKey, best);
          this.logger(`Resolved missing asset ${requestedPath} -> ${best}`);
          return best;
        }
      }

      this.fallbackPathCache.set(cacheKey, null);
      if (matches.length > 1) {
        throw new Error(
          `Referenced local file was missing and matched multiple candidates for ${requestedPath}: ${matches.join(", ")}`
        );
      }

      throw new Error(`Could not find referenced local file: ${requestedPath}`);
    }
  }

  private fileNameFromUrl(remoteUrl: string, contentType?: string): string {
    try {
      const url = new URL(remoteUrl);
      const fromPath = path.basename(url.pathname);
      if (fromPath && fromPath !== "/") {
        return decodeURIComponent(fromPath);
      }
    } catch {
      return "remote-asset";
    }

    const extension = typeof contentType === "string" ? mime.extension(contentType) : false;
    return extension ? `remote-asset.${extension}` : "remote-asset";
  }

  private hashBuffer(buffer: Buffer): string {
    return crypto.createHash("sha256").update(buffer).digest("hex");
  }

  private async findByFileName(directory: string, fileName: string): Promise<string[]> {
    const matches: string[] = [];
    const entries = await fs.readdir(directory, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }

      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        matches.push(...(await this.findByFileName(fullPath, fileName)));
        continue;
      }

      if (entry.isFile() && entry.name.localeCompare(fileName, undefined, { sensitivity: "accent" }) === 0) {
        matches.push(fullPath);
      }
    }

    return matches;
  }

  private chooseBestCandidate(requestedPath: string, matches: string[]): string | null {
    const ranked = matches
      .map((candidate) => ({
        candidate,
        score: this.scoreCandidate(requestedPath, candidate)
      }))
      .sort((left, right) => right.score - left.score);

    if (!ranked.length) {
      return null;
    }

    if (ranked.length === 1) {
      return ranked[0].candidate;
    }

    if (ranked[0].score > ranked[1].score) {
      return ranked[0].candidate;
    }

    return null;
  }

  private scoreCandidate(requestedPath: string, candidate: string): number {
    const requestedSegments = normalizeForManifest(path.relative(this.rootDir, requestedPath)).split("/");
    const candidateSegments = normalizeForManifest(path.relative(this.rootDir, candidate)).split("/");
    const requestedDir = requestedSegments.slice(0, -1);
    const candidateDir = candidateSegments.slice(0, -1);

    const normalizeSegment = (value: string) =>
      value
        .toLowerCase()
        .replace(/\(\d+\)/g, "")
        .replace(/\bcopy\b/g, "")
        .replace(/\s+\d+$/g, "")
        .replace(/[^a-z0-9]+/g, "");

    let commonPrefix = 0;
    while (
      commonPrefix < requestedDir.length &&
      commonPrefix < candidateDir.length &&
      normalizeSegment(requestedDir[commonPrefix]) === normalizeSegment(candidateDir[commonPrefix])
    ) {
      commonPrefix += 1;
    }

    const requestedLeaf = normalizeSegment(requestedDir[requestedDir.length - 1] ?? "");
    const candidateLeaf = normalizeSegment(candidateDir[candidateDir.length - 1] ?? "");
    const requestedParent = normalizeSegment(requestedDir[requestedDir.length - 2] ?? "");
    const candidateParent = normalizeSegment(candidateDir[candidateDir.length - 2] ?? "");

    let score = commonPrefix * 10;
    if (requestedLeaf && candidateLeaf === requestedLeaf) {
      score += 50;
    } else if (requestedLeaf && (candidateLeaf.includes(requestedLeaf) || requestedLeaf.includes(candidateLeaf))) {
      score += 20;
    }

    if (requestedParent && candidateParent === requestedParent) {
      score += 15;
    }

    score -= Math.abs(requestedDir.length - candidateDir.length);
    return score;
  }

  private async withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
    let timeoutHandle: NodeJS.Timeout | undefined;

    try {
      return await Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => {
          timeoutHandle = setTimeout(() => reject(new Error(message)), timeoutMs);
        })
      ]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  private async withRetries<T>(operation: () => Promise<T>, label: string): Promise<T> {
    let attempt = 0;

    while (true) {
      attempt += 1;

      try {
        return await operation();
      } catch (error) {
        if (attempt >= 3) {
          throw error;
        }

        const delayMs = Math.min(1000 * 2 ** (attempt - 1), 5000);
        this.logger(`Retrying after failure to ${label} (attempt ${attempt + 1}/3): ${(error as Error).message}`);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}
