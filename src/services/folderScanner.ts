import path from "node:path";
import { promises as fs } from "node:fs";
import { FolderNode, MarkdownNode, ScannedTree } from "../shared/types";
import { isMarkdownFile, normalizeForManifest } from "../shared/utils";

async function readDirectoryEntries(directory: string) {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => !entry.name.startsWith("."))
    .filter((entry) => entry.name.toLowerCase() !== "desktop.ini")
    .filter((entry) => !(entry.isDirectory() && entry.name.toLowerCase() === "_resources"))
    .sort((left, right) => left.name.localeCompare(right.name, undefined, { sensitivity: "base" }));
}

async function scanFolderRecursive(rootDir: string, directory: string): Promise<FolderNode> {
  const entries = await readDirectoryEntries(directory);
  const folderNode: FolderNode = {
    kind: "folder",
    absolutePath: directory,
    relativePath: normalizeForManifest(path.relative(rootDir, directory) || "."),
    name: path.basename(directory),
    children: [],
    markdownFiles: []
  };

  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      folderNode.children.push(await scanFolderRecursive(rootDir, fullPath));
      continue;
    }

    if (entry.isFile() && isMarkdownFile(entry.name)) {
      const markdownNode: MarkdownNode = {
        kind: "markdown",
        absolutePath: fullPath,
        relativePath: normalizeForManifest(path.relative(rootDir, fullPath)),
        parentRelativePath: folderNode.relativePath,
        fileName: entry.name,
        baseName: path.parse(entry.name).name
      };
      folderNode.markdownFiles.push(markdownNode);
    }
  }

  return folderNode;
}

function flattenFolders(folder: FolderNode, result: FolderNode[] = []): FolderNode[] {
  result.push(folder);
  for (const child of folder.children) {
    flattenFolders(child, result);
  }
  return result;
}

function flattenMarkdown(folder: FolderNode, result: MarkdownNode[] = []): MarkdownNode[] {
  result.push(...folder.markdownFiles);
  for (const child of folder.children) {
    flattenMarkdown(child, result);
  }
  return result;
}

export async function scanFolderTree(rootDir: string): Promise<ScannedTree> {
  const absoluteRoot = path.resolve(rootDir);
  const root = await scanFolderRecursive(absoluteRoot, absoluteRoot);

  return {
    root,
    foldersInOrder: flattenFolders(root),
    markdownFilesInOrder: flattenMarkdown(root)
  };
}
