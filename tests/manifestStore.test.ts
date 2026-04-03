import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { ManifestStore } from "../src/services/manifestStore";

const tempRoots: string[] = [];

async function createTempRoot(): Promise<string> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "notion-md-importer-"));
  tempRoots.push(tempRoot);
  return tempRoot;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe("ManifestStore", () => {
  it("persists page and asset records across save/load", async () => {
    const root = await createTempRoot();
    const store = new ManifestStore(root);
    await store.load();

    store.upsertPage({
      localPath: "Guides/Intro.md",
      kind: "markdown",
      notionPageId: "page-123",
      parentLocalPath: "Guides",
      contentHash: "hash-a",
      title: "Intro",
      lastImportedAt: "2026-03-28T00:00:00.000Z"
    });

    store.upsertAsset({
      hash: "asset-hash",
      absolutePath: path.join(root, "assets", "photo.png"),
      relativeToRoot: "assets/photo.png",
      fileName: "photo.png",
      fileUploadId: "upload-123",
      lastUploadedAt: "2026-03-28T00:00:00.000Z",
      contentType: "image/png"
    });

    await store.save();

    const reloaded = new ManifestStore(root);
    await reloaded.load();

    expect(reloaded.getPage("Guides/Intro.md")?.notionPageId).toBe("page-123");
    expect(reloaded.getAsset("asset-hash")?.fileUploadId).toBe("upload-123");
    expect(await fs.stat(path.join(root, ".notion-import-manifest.json"))).toBeTruthy();
  });
});
