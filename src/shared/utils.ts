import crypto from "node:crypto";
import path from "node:path";
import { promises as fs } from "node:fs";

export function normalizeForManifest(inputPath: string): string {
  const normalized = path.normalize(inputPath).replace(/\\/g, "/");
  return normalized.replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
}

export function ensurePageId(pageId: string): string {
  const trimmed = pageId.trim();
  if (!trimmed) {
    throw new Error("A target parent Notion page ID is required.");
  }

  return trimmed.includes("-")
    ? trimmed
    : trimmed.replace(
        /^([0-9a-fA-F]{8})([0-9a-fA-F]{4})([0-9a-fA-F]{4})([0-9a-fA-F]{4})([0-9a-fA-F]{12})$/,
        "$1-$2-$3-$4-$5"
      );
}

export async function hashString(value: string): Promise<string> {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

export async function hashFile(filePath: string): Promise<string> {
  const buffer = await fs.readFile(filePath);
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

export function isMarkdownFile(filePath: string): boolean {
  return /\.(md|markdown)$/i.test(filePath);
}

export function isProbablyLocalReference(target: string): boolean {
  if (!target) {
    return false;
  }

  return !/^(https?:|data:|mailto:|#|notion:)/i.test(target);
}

export function isRemoteHttpReference(target: string): boolean {
  return /^https?:\/\//i.test(target.trim());
}

export function sanitizePageTitle(title: string): string {
  const trimmed = title.trim().replace(/\s+/g, " ");
  return trimmed || "Untitled";
}

export function toDisplayPath(rootDir: string, absolutePath: string): string {
  const relative = path.relative(rootDir, absolutePath);
  return relative || ".";
}
