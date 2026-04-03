import path from "node:path";
import { promises as fs } from "node:fs";
import { FileReference, MarkdownMetadata, OrderedContentPart, ProcessedMarkdown, UploadedAsset } from "../shared/types";
import { hashString, isProbablyLocalReference, isRemoteHttpReference, sanitizePageTitle } from "../shared/utils";
import { FileUploader } from "./fileUploader";

const markdownImagePattern = /!\[([^\]]*)\]\(([^)]+)\)/g;
const markdownLinkPattern = /(?<!!)\[([^\]]+)\]\(([^)]+)\)/g;
const wikiEmbedPattern = /!\[\[([^\]]+)\]\]/g;
const htmlImagePattern = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
const htmlFilePattern = /<(a|file|pdf)\s+[^>]*(?:href|src)=["']([^"']+)["'][^>]*>(.*?)<\/(?:a|file|pdf)>/gi;

export function extractTitleFromMarkdown(markdown: string, fallbackTitle: string): string {
  const lines = markdown.split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^#\s+(.+?)\s*$/);
    if (match) {
      return sanitizePageTitle(match[1]);
    }
  }

  return sanitizePageTitle(fallbackTitle);
}

function parseMetadataValue(rawValue: string): string | string[] {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return "";
  }

  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const inner = trimmed.slice(1, -1).trim();
    if (!inner) {
      return [];
    }

    return inner
      .split(",")
      .map((value) => value.trim().replace(/^['"]|['"]$/g, ""))
      .filter(Boolean);
  }

  return trimmed.replace(/^['"]|['"]$/g, "");
}

function parseFrontmatter(markdown: string): { metadata: MarkdownMetadata; content: string } {
  const normalized = markdown.replace(/^\uFEFF/, "");
  const frontmatterMatch = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!frontmatterMatch) {
    return {
      metadata: {},
      content: normalized
    };
  }

  const metadata: MarkdownMetadata = {};
  for (const line of frontmatterMatch[1].split(/\r?\n/)) {
    const match = line.match(/^([^:#]+):\s*(.*)$/);
    if (!match) {
      continue;
    }

    metadata[sanitizePageTitle(match[1])] = parseMetadataValue(match[2]);
  }

  return {
    metadata,
    content: normalized.slice(frontmatterMatch[0].length)
  };
}

function resolveLocalPath(markdownFilePath: string, rawUrl: string): string {
  const cleaned = rawUrl.trim().replace(/^<|>$/g, "").split("?")[0].split("#")[0];
  return path.resolve(path.dirname(markdownFilePath), cleaned);
}

function blockTypeForPath(rawPath: string): "image" | "file" | "pdf" {
  const lower = rawPath.toLowerCase();
  if (lower.endsWith(".pdf")) {
    return "pdf";
  }

  if (/\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i.test(lower)) {
    return "image";
  }

  return "file";
}

function dedupeReferences(references: FileReference[]): FileReference[] {
  const seen = new Set<string>();
  return references.filter((reference) => {
    const key = `${reference.raw}|${reference.absolutePath}`;
    if (seen.has(key)) {
      return false;
    }

    seen.add(key);
    return true;
  });
}

function collectMatches(
  markdown: string,
  pattern: RegExp,
  builder: (match: RegExpExecArray) => Omit<FileReference, "raw"> | undefined
): Array<FileReference & { start: number; end: number }> {
  const collected: Array<FileReference & { start: number; end: number }> = [];
  const regex = new RegExp(pattern.source, pattern.flags);
  let match: RegExpExecArray | null;

  while ((match = regex.exec(markdown)) !== null) {
    const built = builder(match);
    if (!built) {
      continue;
    }

    collected.push({
      raw: match[0],
      ...built,
      start: match.index,
      end: match.index + match[0].length
    });
  }

  return collected;
}

function collectLocalReferences(markdown: string, markdownFilePath: string): FileReference[] {
  const collected = collectOrderedLocalReferences(markdown, markdownFilePath).map(({ start: _start, end: _end, ...rest }) => rest);
  return dedupeReferences(collected);
}

function collectOrderedLocalReferences(markdown: string, markdownFilePath: string): Array<FileReference & { start: number; end: number }> {
  const collected: Array<FileReference & { start: number; end: number }> = [];

  collected.push(
    ...collectMatches(markdown, markdownImagePattern, (match) => {
      const originalUrl = match[2].trim();
      if (!isProbablyLocalReference(originalUrl) && !isRemoteHttpReference(originalUrl)) {
        return undefined;
      }

      return {
        originalUrl,
        absolutePath: isRemoteHttpReference(originalUrl) ? originalUrl : resolveLocalPath(markdownFilePath, originalUrl),
        altText: match[1],
        notionBlockType: "image",
        sourceType: isRemoteHttpReference(originalUrl) ? "remote" : "local"
      };
    })
  );

  collected.push(
    ...collectMatches(markdown, markdownLinkPattern, (match) => {
      const originalUrl = match[2].trim();
      if (!isProbablyLocalReference(originalUrl)) {
        return undefined;
      }

      return {
        originalUrl,
        absolutePath: resolveLocalPath(markdownFilePath, originalUrl),
        altText: match[1],
        notionBlockType: blockTypeForPath(originalUrl)
      };
    })
  );

  collected.push(
    ...collectMatches(markdown, wikiEmbedPattern, (match) => {
      const originalUrl = match[1].trim();
      if (!isProbablyLocalReference(originalUrl)) {
        return undefined;
      }

      return {
        originalUrl,
        absolutePath: resolveLocalPath(markdownFilePath, originalUrl),
        altText: path.basename(originalUrl),
        notionBlockType: blockTypeForPath(originalUrl)
      };
    })
  );

  collected.push(
    ...collectMatches(markdown, htmlImagePattern, (match) => {
      const originalUrl = match[1].trim();
      if (!isProbablyLocalReference(originalUrl) && !isRemoteHttpReference(originalUrl)) {
        return undefined;
      }

      return {
        originalUrl,
        absolutePath: isRemoteHttpReference(originalUrl) ? originalUrl : resolveLocalPath(markdownFilePath, originalUrl),
        notionBlockType: "image",
        sourceType: isRemoteHttpReference(originalUrl) ? "remote" : "local"
      };
    })
  );

  collected.push(
    ...collectMatches(markdown, htmlFilePattern, (match) => {
      const originalUrl = match[2].trim();
      if (!isProbablyLocalReference(originalUrl)) {
        return undefined;
      }

      return {
        originalUrl,
        absolutePath: resolveLocalPath(markdownFilePath, originalUrl),
        altText: match[3]?.trim() || undefined,
        notionBlockType: blockTypeForPath(originalUrl)
      };
    })
  );

  return collected
    .sort((left, right) => left.start - right.start)
    .filter((reference, index, all) => {
      if (index === 0) {
        return true;
      }

      const previous = all[index - 1];
      return !(reference.start < previous.end);
    });
}

function placeholderForAsset(asset: UploadedAsset): string {
  const label = asset.altText || asset.fileName;
  return `> Embedded ${asset.notionBlockType} attached below: ${label}`;
}

type MarkdownUploader = Pick<FileUploader, "uploadIfNeeded"> & Partial<Pick<FileUploader, "uploadRemoteIfNeeded">>;

function firstStringMetadataValue(metadata: MarkdownMetadata, key: string): string | undefined {
  const value = metadata[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function decodeHtmlAttribute(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function extractMetaImage(html: string, pageUrl: string): string | undefined {
  const metaPatterns = [
    /<meta\s+(?:[^>]*?\s)?property=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta\s+(?:[^>]*?\s)?name=["']twitter:image(?::src)?["'][^>]*content=["']([^"']+)["'][^>]*>/i,
    /<meta\s+(?:[^>]*?\s)?content=["']([^"']+)["'][^>]*property=["']og:image(?::secure_url)?["'][^>]*>/i,
    /<meta\s+(?:[^>]*?\s)?content=["']([^"']+)["'][^>]*name=["']twitter:image(?::src)?["'][^>]*>/i
  ];

  for (const pattern of metaPatterns) {
    const match = html.match(pattern);
    const rawValue = match?.[1]?.trim();
    if (!rawValue) {
      continue;
    }

    try {
      return new URL(decodeHtmlAttribute(rawValue), pageUrl).toString();
    } catch {
      continue;
    }
  }

  return undefined;
}

async function uploadCoverImageFromArticleMetadata(
  metadata: MarkdownMetadata,
  uploader: MarkdownUploader,
  onWarning?: (message: string) => void
): Promise<UploadedAsset | undefined> {
  const articleUrl = firstStringMetadataValue(metadata, "URL");
  if (!articleUrl || !uploader.uploadRemoteIfNeeded) {
    return undefined;
  }

  try {
    const response = await fetch(articleUrl, {
      redirect: "follow",
      headers: {
        "User-Agent": "notion-md-importer/0.1.0"
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    const coverUrl = extractMetaImage(html, articleUrl);
    if (!coverUrl) {
      return undefined;
    }

    return await uploader.uploadRemoteIfNeeded(coverUrl, "image", "Cover image");
  } catch (error) {
    onWarning?.(`Could not derive cover image from article URL ${articleUrl}. ${(error as Error).message}`);
    return undefined;
  }
}

export async function processMarkdownFile(
  markdownFilePath: string,
  fallbackTitle: string,
  uploader: MarkdownUploader,
  onWarning?: (message: string) => void
): Promise<ProcessedMarkdown> {
  const sourceMarkdown = await fs.readFile(markdownFilePath, "utf8");
  const { metadata, content } = parseFrontmatter(sourceMarkdown);
  const metadataTitle = typeof metadata.Title === "string" ? metadata.Title : undefined;
  const title = sanitizePageTitle(metadataTitle || extractTitleFromMarkdown(content, fallbackTitle));
  const localReferences = collectOrderedLocalReferences(content, markdownFilePath);
  let rewrittenMarkdown = content;
  const uploadedAssets: UploadedAsset[] = [];
  const orderedContent: OrderedContentPart[] = [];
  let lastIndex = 0;

  for (const reference of localReferences) {
    const leadingMarkdown = content.slice(lastIndex, reference.start);
    if (leadingMarkdown) {
      orderedContent.push({
        kind: "markdown",
        markdown: leadingMarkdown
      });
    }

    try {
      const uploaded =
        reference.sourceType === "remote"
          ? await (() => {
              if (!uploader.uploadRemoteIfNeeded) {
                throw new Error(`Remote asset uploads are not configured for ${reference.originalUrl}`);
              }

              return uploader.uploadRemoteIfNeeded(reference.originalUrl, reference.notionBlockType, reference.altText);
            })()
          : await uploader.uploadIfNeeded(reference.absolutePath, reference.notionBlockType, reference.altText);
      uploadedAssets.push(uploaded);
      orderedContent.push({
        kind: "asset",
        asset: uploaded
      });
      rewrittenMarkdown = rewrittenMarkdown.replace(reference.raw, placeholderForAsset(uploaded));
    } catch (error) {
      const assetKind = reference.sourceType === "remote" ? "remote asset" : "local asset";
      const warningMessage = `Missing ${assetKind} for ${path.basename(markdownFilePath)}: ${reference.originalUrl}`;
      onWarning?.(`${warningMessage}. ${(error as Error).message}`);
      const placeholder = `> Missing ${assetKind} during import: ${reference.originalUrl}`;
      orderedContent.push({
        kind: "markdown",
        markdown: placeholder
      });
      rewrittenMarkdown = rewrittenMarkdown.replace(reference.raw, placeholder);
    }

    lastIndex = reference.end;
  }

  const trailingMarkdown = content.slice(lastIndex);
  if (trailingMarkdown) {
    orderedContent.push({
      kind: "markdown",
      markdown: trailingMarkdown
    });
  }

  const contentHash = await hashString(`${title}\n---\n${JSON.stringify(metadata)}\n---\n${rewrittenMarkdown}`);
  const firstImageAsset = uploadedAssets.find((asset) => asset.notionBlockType === "image");
  const coverImageAsset = (await uploadCoverImageFromArticleMetadata(metadata, uploader, onWarning)) ?? firstImageAsset;

  return {
    title,
    metadata,
    rewrittenMarkdown,
    sourceMarkdown,
    contentHash,
    uploadedAssets,
    orderedContent,
    firstImageAsset,
    coverImageAsset
  };
}
