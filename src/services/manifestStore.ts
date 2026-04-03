import path from "node:path";
import { promises as fs } from "node:fs";
import { ImportManifest, PageRecord, AssetRecord } from "../shared/types";
import { MANIFEST_FILE_NAME } from "../shared/constants";

export class ManifestStore {
  public readonly manifestPath: string;
  private manifest: ImportManifest;

  public constructor(rootDir: string, manifestPath?: string) {
    this.manifestPath = manifestPath ?? path.join(rootDir, MANIFEST_FILE_NAME);
    this.manifest = {
      version: 1,
      rootDir,
      pages: {},
      assets: {}
    };
  }

  public async load(): Promise<ImportManifest> {
    try {
      const raw = await fs.readFile(this.manifestPath, "utf8");
      const parsed = JSON.parse(raw) as ImportManifest;
      this.manifest = {
        version: 1,
        rootDir: parsed.rootDir,
        pages: parsed.pages ?? {},
        assets: parsed.assets ?? {}
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    return this.manifest;
  }

  public getPage(localPath: string): PageRecord | undefined {
    return this.manifest.pages[localPath];
  }

  public upsertPage(record: PageRecord): void {
    this.manifest.pages[record.localPath] = record;
  }

  public getAsset(hash: string): AssetRecord | undefined {
    return this.manifest.assets[hash];
  }

  public upsertAsset(record: AssetRecord): void {
    this.manifest.assets[record.hash] = record;
  }

  public snapshot(): ImportManifest {
    return this.manifest;
  }

  public async save(): Promise<void> {
    await fs.writeFile(this.manifestPath, `${JSON.stringify(this.manifest, null, 2)}\n`, "utf8");
  }
}
