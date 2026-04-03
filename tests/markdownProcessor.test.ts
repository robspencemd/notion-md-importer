import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractTitleFromMarkdown, processMarkdownFile } from "../src/services/markdownProcessor";

const tempRoots: string[] = [];

async function createTempRoot(): Promise<string> {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "notion-md-importer-"));
  tempRoots.push(tempRoot);
  return tempRoot;
}

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
  vi.unstubAllGlobals();
});

describe("extractTitleFromMarkdown", () => {
  it("uses the first H1 when present", () => {
    expect(extractTitleFromMarkdown("Intro\n# Hello World\n## Next", "fallback")).toBe("Hello World");
  });

  it("falls back to the filename when no H1 exists", () => {
    expect(extractTitleFromMarkdown("## Section", "Doc Name")).toBe("Doc Name");
  });
});

describe("processMarkdownFile", () => {
  it("rewrites local image references into attachment placeholders", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.mkdir(path.join(root, "assets"));
    await fs.writeFile(path.join(root, "assets", "photo.png"), "png");
    await fs.writeFile(
      markdownPath,
      "# Guide\n\nSee this image:\n\n![Alt text](./assets/photo.png)\n<img src=\"./assets/photo.png\" />\n"
    );

    const uploadIfNeeded = vi.fn(async (absolutePath: string) => ({
      absolutePath,
      relativeToRoot: "assets/photo.png",
      hash: "hash-1",
      fileName: "photo.png",
      fileUploadId: "upload-1",
      contentType: "image/png",
      notionBlockType: "image" as const,
      altText: "Alt text"
    }));

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded: vi.fn() });

    expect(processed.title).toBe("Guide");
    expect(processed.uploadedAssets).toHaveLength(2);
    expect(processed.rewrittenMarkdown).toContain("Embedded image attached below");
    expect(uploadIfNeeded).toHaveBeenCalledTimes(2);
    expect(processed.orderedContent.map((part) => part.kind)).toEqual(["markdown", "asset", "markdown", "asset", "markdown"]);
  });

  it("rewrites local markdown links for attachments", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.mkdir(path.join(root, "assets"));
    await fs.writeFile(path.join(root, "assets", "brief.pdf"), "pdf");
    await fs.writeFile(markdownPath, "# Guide\n\nRead the [brief](./assets/brief.pdf).\n");

    const uploadIfNeeded = vi.fn(async (absolutePath: string, preferredType?: "image" | "file" | "pdf") => ({
      absolutePath,
      relativeToRoot: "assets/brief.pdf",
      hash: "hash-2",
      fileName: "brief.pdf",
      fileUploadId: "upload-2",
      contentType: "application/pdf",
      notionBlockType: preferredType ?? ("pdf" as const),
      altText: "brief"
    }));

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded: vi.fn() });

    expect(processed.rewrittenMarkdown).toContain("Embedded pdf attached below");
    expect(processed.uploadedAssets[0]?.notionBlockType).toBe("pdf");
  });

  it("rewrites Obsidian-style wiki embeds for local images", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.mkdir(path.join(root, "_resources", "Guide"), { recursive: true });
    await fs.writeFile(path.join(root, "_resources", "Guide", "image.avif"), "img");
    await fs.writeFile(markdownPath, "# Guide\n\n![[./_resources/Guide/image.avif]]\n");

    const uploadIfNeeded = vi.fn(async (absolutePath: string, preferredType?: "image" | "file" | "pdf") => ({
      absolutePath,
      relativeToRoot: "_resources/Guide/image.avif",
      hash: "hash-3",
      fileName: "image.avif",
      fileUploadId: "upload-3",
      contentType: "image/avif",
      notionBlockType: preferredType ?? ("image" as const),
      altText: "image.avif"
    }));

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded: vi.fn() });

    expect(processed.rewrittenMarkdown).toContain("Embedded image attached below");
    expect(processed.uploadedAssets[0]?.notionBlockType).toBe("image");
  });

  it("downloads remote markdown images for upload", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.writeFile(markdownPath, "# Guide\n\n![Remote](https://example.com/image.png)\n");

    const uploadRemoteIfNeeded = vi.fn(async (remoteUrl: string, preferredType?: "image" | "file" | "pdf") => ({
      absolutePath: remoteUrl,
      relativeToRoot: remoteUrl,
      hash: "hash-remote",
      fileName: "image.png",
      fileUploadId: "upload-remote",
      contentType: "image/png",
      notionBlockType: preferredType ?? ("image" as const),
      altText: "Remote"
    }));

    const uploadIfNeeded = vi.fn();

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded });

    expect(uploadRemoteIfNeeded).toHaveBeenCalledTimes(1);
    expect(uploadIfNeeded).not.toHaveBeenCalled();
    expect(processed.uploadedAssets[0]?.fileName).toBe("image.png");
    expect(processed.rewrittenMarkdown).toContain("Embedded image attached below");
  });

  it("parses frontmatter metadata, removes it from the body, and prefers metadata title", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.writeFile(
      markdownPath,
      "---\nTitle: Metadata Title\nAuthor: Example Author\nTags: [alpha, beta]\n---\n# Body Heading\n\nBody copy.\n"
    );

    const uploadIfNeeded = vi.fn();
    const uploadRemoteIfNeeded = vi.fn();

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded });

    expect(processed.title).toBe("Metadata Title");
    expect(processed.metadata).toEqual({
      Title: "Metadata Title",
      Author: "Example Author",
      Tags: ["alpha", "beta"]
    });
    expect(processed.rewrittenMarkdown).not.toContain("Title: Metadata Title");
    expect(processed.rewrittenMarkdown).toContain("# Body Heading");
  });

  it("tracks the first uploaded image for cover assignment", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.mkdir(path.join(root, "assets"));
    await fs.writeFile(path.join(root, "assets", "first.png"), "png");
    await fs.writeFile(path.join(root, "assets", "second.png"), "png");
    await fs.writeFile(
      markdownPath,
      "# Guide\n\n![First](./assets/first.png)\n\n![Second](./assets/second.png)\n"
    );

    const uploadIfNeeded = vi
      .fn()
      .mockImplementationOnce(async (absolutePath: string) => ({
        absolutePath,
        relativeToRoot: "assets/first.png",
        hash: "hash-first",
        fileName: "first.png",
        fileUploadId: "upload-first",
        contentType: "image/png",
        notionBlockType: "image" as const,
        altText: "First"
      }))
      .mockImplementationOnce(async (absolutePath: string) => ({
        absolutePath,
        relativeToRoot: "assets/second.png",
        hash: "hash-second",
        fileName: "second.png",
        fileUploadId: "upload-second",
        contentType: "image/png",
        notionBlockType: "image" as const,
        altText: "Second"
      }));

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded, uploadRemoteIfNeeded: vi.fn() });

    expect(processed.firstImageAsset?.fileUploadId).toBe("upload-first");
  });

  it("prefers og:image from the article URL for cover assignment", async () => {
    const root = await createTempRoot();
    const markdownPath = path.join(root, "Guide.md");
    await fs.writeFile(
      markdownPath,
      "---\nURL: https://example.com/article\n---\n# Guide\n\n![Body](https://example.com/body-image.png)\n"
    );

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL) => {
        expect(String(input)).toBe("https://example.com/article");
        return {
          ok: true,
          text: async () =>
            '<html><head><meta property="og:image" content="https://cdn.example.com/cover.jpg" /></head></html>'
        };
      })
    );

    const uploadRemoteIfNeeded = vi
      .fn()
      .mockImplementationOnce(async (remoteUrl: string) => ({
        absolutePath: remoteUrl,
        relativeToRoot: remoteUrl,
        hash: "hash-body",
        fileName: "body-image.png",
        fileUploadId: "upload-body",
        contentType: "image/png",
        notionBlockType: "image" as const,
        altText: "Body"
      }))
      .mockImplementationOnce(async (remoteUrl: string) => ({
        absolutePath: remoteUrl,
        relativeToRoot: remoteUrl,
        hash: "hash-cover",
        fileName: "cover.jpg",
        fileUploadId: "upload-cover",
        contentType: "image/jpeg",
        notionBlockType: "image" as const,
        altText: "Cover image"
      }));

    const processed = await processMarkdownFile(markdownPath, "Guide", { uploadIfNeeded: vi.fn(), uploadRemoteIfNeeded });

    expect(processed.firstImageAsset?.fileUploadId).toBe("upload-body");
    expect(processed.coverImageAsset?.fileUploadId).toBe("upload-cover");
    expect(uploadRemoteIfNeeded).toHaveBeenNthCalledWith(2, "https://cdn.example.com/cover.jpg", "image", "Cover image");
  });
});
