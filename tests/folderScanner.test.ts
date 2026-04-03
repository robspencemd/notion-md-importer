import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { scanFolderTree } from "../src/services/folderScanner";

const tempRoots: string[] = [];

async function createTempRoot(): Promise<string> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "notion-md-importer-"));
  tempRoots.push(tempRoot);
  return tempRoot;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe("scanFolderTree", () => {
  it("preserves folder-first traversal order and discovers markdown files", async () => {
    const root = await createTempRoot();
    await fs.mkdir(path.join(root, "Guides", "Sub"), { recursive: true });
    await fs.writeFile(path.join(root, "Home.md"), "# Home");
    await fs.writeFile(path.join(root, "Guides", "Alpha.markdown"), "# Alpha");
    await fs.writeFile(path.join(root, "Guides", "Sub", "Beta.md"), "# Beta");
    await fs.writeFile(path.join(root, "notes.txt"), "ignore");

    const tree = await scanFolderTree(root);

    expect(tree.foldersInOrder.map((folder) => folder.relativePath)).toEqual([".", "Guides", "Guides/Sub"]);
    expect(tree.markdownFilesInOrder.map((file) => file.relativePath)).toEqual([
      "Home.md",
      "Guides/Alpha.markdown",
      "Guides/Sub/Beta.md"
    ]);
  });

  it("ignores _resources folders and desktop.ini files", async () => {
    const root = await createTempRoot();
    await fs.mkdir(path.join(root, "_resources", "Article"), { recursive: true });
    await fs.writeFile(path.join(root, "Article.md"), "# Article");
    await fs.writeFile(path.join(root, "desktop.ini"), "ignored");
    await fs.writeFile(path.join(root, "_resources", "Article", "image.png"), "img");

    const tree = await scanFolderTree(root);

    expect(tree.foldersInOrder.map((folder) => folder.relativePath)).toEqual(["."]);
    expect(tree.markdownFilesInOrder.map((file) => file.relativePath)).toEqual(["Article.md"]);
  });
});
