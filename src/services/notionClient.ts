import { Client } from "@notionhq/client";
import { NotionDataSourceResponse, NotionPageResponse, UploadedAsset } from "../shared/types";
import { NOTION_VERSION, USER_AGENT } from "../shared/constants";

interface RequestOptions {
  method: "GET" | "POST" | "PATCH";
  path: string;
  body?: unknown;
}

export class NotionMarkdownClient {
  public readonly sdk: Client;

  public constructor(private readonly apiKey: string, private readonly logger: (message: string) => void) {
    this.sdk = new Client({ auth: apiKey });
  }

  public async createDataSourcePageWithTemplate(
    dataSourceId: string,
    properties: Record<string, unknown>,
    timezone = "America/Los_Angeles"
  ): Promise<NotionPageResponse> {
    return this.request<NotionPageResponse>({
      method: "POST",
      path: "/pages",
      body: {
        parent: {
          type: "data_source_id",
          data_source_id: dataSourceId
        },
        properties,
        template: {
          type: "default",
          timezone
        }
      }
    });
  }

  public async updatePageProperties(pageId: string, properties: Record<string, unknown>): Promise<void> {
    if (!Object.keys(properties).length) {
      return;
    }

    await this.request({
      method: "PATCH",
      path: `/pages/${pageId}`,
      body: {
        properties
      }
    });
  }

  public async updatePageCover(pageId: string, fileUploadId: string): Promise<void> {
    await this.request({
      method: "PATCH",
      path: `/pages/${pageId}`,
      body: {
        cover: {
          type: "file_upload",
          file_upload: {
            id: fileUploadId
          }
        }
      }
    });
  }

  public async replacePageMarkdown(pageId: string, markdown: string, allowDeletingContent = false): Promise<void> {
    await this.request({
      method: "PATCH",
      path: `/pages/${pageId}/markdown`,
      body: {
        type: "replace_content",
        replace_content: {
          new_str: markdown,
          allow_deleting_content: allowDeletingContent
        }
      }
    });
  }

  public async appendPageMarkdown(pageId: string, markdown: string): Promise<void> {
    if (!markdown) {
      return;
    }

    await this.request({
      method: "PATCH",
      path: `/pages/${pageId}/markdown`,
      body: {
        type: "insert_content",
        insert_content: {
          content: markdown
        }
      }
    });
  }

  public async appendUploadedAssets(pageId: string, assets: UploadedAsset[]): Promise<void> {
    if (!assets.length) {
      return;
    }

    const children = assets.map((asset) => ({
      object: "block",
      type: asset.notionBlockType,
      [asset.notionBlockType]: {
        type: "file_upload",
        caption: asset.altText
          ? [
              {
                type: "text",
                text: {
                  content: asset.altText
                }
              }
            ]
          : [],
        file_upload: {
          id: asset.fileUploadId
        }
      }
    }));

    await this.request({
      method: "PATCH",
      path: `/blocks/${pageId}/children`,
      body: {
        children
      }
    });
  }

  public async retrievePage(pageId: string): Promise<NotionPageResponse> {
    return this.request<NotionPageResponse>({
      method: "GET",
      path: `/pages/${pageId}`
    });
  }

  public async verifyDataSourceAccess(dataSourceId: string): Promise<NotionDataSourceResponse> {
    return this.request<NotionDataSourceResponse>({
      method: "GET",
      path: `/data_sources/${dataSourceId}`
    });
  }

  private async request<T = void>(options: RequestOptions): Promise<T> {
    let attempt = 0;

    while (true) {
      attempt += 1;

      const response = await fetch(`https://api.notion.com/v1${options.path}`, {
        method: options.method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          "Notion-Version": NOTION_VERSION,
          "User-Agent": USER_AGENT
        },
        body: options.body ? JSON.stringify(options.body) : undefined
      });

      if (response.ok) {
        if (response.status === 204) {
          return undefined as T;
        }

        return (await response.json()) as T;
      }

      const bodyText = await response.text();
      const retryAfterHeader = response.headers.get("retry-after");
      const retryAfterMs = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) * 1000 : undefined;

      if ((response.status === 429 || response.status >= 500) && attempt < 6) {
        const backoff = retryAfterMs ?? Math.min(1000 * 2 ** (attempt - 1), 10000);
        this.logger(`Retrying Notion API request after ${response.status}: ${options.method} ${options.path}`);
        await new Promise((resolve) => setTimeout(resolve, backoff));
        continue;
      }

      if (response.status === 403) {
        throw new Error(
          `Notion permission error for ${options.method} ${options.path}. ` +
            "Check that the integration has the required capabilities and that the target page is shared with it."
        );
      }

      if (response.status === 404) {
        throw new Error(
          `Notion resource not found for ${options.method} ${options.path}. ` +
            "The page may not exist or may not be shared with the integration."
        );
      }

      throw new Error(
        `Notion API request failed (${response.status}) for ${options.method} ${options.path}: ${bodyText}`
      );
    }
  }
}
