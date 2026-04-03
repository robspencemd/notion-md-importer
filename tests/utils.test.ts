import { describe, expect, it } from "vitest";
import { ensurePageId, normalizeForManifest } from "../src/shared/utils";

describe("normalizeForManifest", () => {
  it("normalizes Windows path separators and lowercase drive letters", () => {
    expect(normalizeForManifest("C:\\Docs\\My Wiki\\Guide.md")).toBe("c:/Docs/My Wiki/Guide.md");
  });
});

describe("ensurePageId", () => {
  it("adds dashes to bare Notion page IDs", () => {
    expect(ensurePageId("123456781234123412341234567890ab")).toBe("12345678-1234-1234-1234-1234567890ab");
  });
});
