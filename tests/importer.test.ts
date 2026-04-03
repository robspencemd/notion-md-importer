import { describe, expect, it } from "vitest";
import { buildFilePropertiesFromAsset, buildPagePropertiesFromMetadata } from "../src/services/importer";
import { NotionDataSourceResponse } from "../src/shared/types";

const sampleDataSource: NotionDataSourceResponse = {
  id: "data-source-1",
  properties: {
    Name: { type: "title", id: "title" },
    URL: { type: "url", id: "url" },
    Source: { type: "rich_text", id: "source" },
    Tags: { type: "multi_select", id: "tags" },
    "Cover Image": { type: "files", id: "cover-image" }
  }
};

describe("buildPagePropertiesFromMetadata", () => {
  it("maps URL directly into a url property", () => {
    const properties = buildPagePropertiesFromMetadata(
      sampleDataSource,
      {
        URL: "https://example.com/article"
      },
      "Example Article"
    );

    expect(properties.URL).toEqual({
      url: "https://example.com/article"
    });
  });

  it("maps Source from publication metadata instead of Author", () => {
    const properties = buildPagePropertiesFromMetadata(
      sampleDataSource,
      {
        Author: "Jane Reporter",
        Publication: "The Atlantic"
      },
      "Example Article"
    );

    expect(properties.Source).toEqual({
      rich_text: [
        {
          type: "text",
          text: {
            content: "The Atlantic"
          }
        }
      ]
    });
    expect(properties.Name).toEqual({
      title: [
        {
          type: "text",
          text: {
            content: "Example Article"
          }
        }
      ]
    });
  });

  it("derives Source from the article URL when publication metadata is missing", () => {
    const properties = buildPagePropertiesFromMetadata(
      sampleDataSource,
      {
        URL: "https://www.howtogeek.com/netflix-documentaries-i-stream-like-podcasts/"
      },
      "Example Article"
    );

    expect(properties.Source).toEqual({
      rich_text: [
        {
          type: "text",
          text: {
            content: "How-To Geek"
          }
        }
      ]
    });
  });

  it("maps the first uploaded image into the Cover Image files property", () => {
    const properties = buildFilePropertiesFromAsset(sampleDataSource, {
      absolutePath: "https://example.com/cover.jpg",
      relativeToRoot: "https://example.com/cover.jpg",
      hash: "cover-hash",
      fileName: "cover.jpg",
      fileUploadId: "file-upload-123",
      contentType: "image/jpeg",
      notionBlockType: "image"
    });

    expect(properties["Cover Image"]).toEqual({
      files: [
        {
          type: "file_upload",
          file_upload: {
            id: "file-upload-123"
          },
          name: "cover.jpg"
        }
      ]
    });
  });

  it("does not map placeholder save tags into Tags or Category-like fields", () => {
    const categoryDataSource: NotionDataSourceResponse = {
      id: "data-source-2",
      properties: {
        Name: { type: "title", id: "title" },
        Tags: { type: "multi_select", id: "tags" },
        Category: { type: "multi_select", id: "category" }
      }
    };

    const properties = buildPagePropertiesFromMetadata(
      categoryDataSource,
      {
        Tags: ["save"]
      },
      "Example Article"
    );

    expect(properties.Tags).toBeUndefined();
    expect(properties.Category).toBeUndefined();
  });

  it("defaults Date Added to today when the field exists and metadata is missing", () => {
    const datedDataSource: NotionDataSourceResponse = {
      id: "data-source-3",
      properties: {
        Name: { type: "title", id: "title" },
        "Date Added": { type: "date", id: "date-added" }
      }
    };

    const properties = buildPagePropertiesFromMetadata(datedDataSource, {}, "Example Article");

    expect(properties["Date Added"]).toEqual({
      date: {
        start: new Date().toISOString().slice(0, 10)
      }
    });
  });
});
