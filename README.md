# Notion Markdown Importer

`notion-md-importer` is a Windows-first TypeScript project with a shared CLI and Electron desktop app for importing local Markdown files into a Notion data source. Each Markdown file becomes a database row created from the data source's default template, then has its properties, cover, and markdown body synchronized from the source file.

## Features

- TypeScript + Node.js core shared by the CLI and Electron desktop app
- Database-row creation using `parent.type = data_source_id` and `template.type = default`
- Current Notion markdown update endpoints as the primary content path after row creation
- Official Notion file upload flow for local images and attachments
- Frontmatter metadata mapped into matching Notion properties when possible
- Cover image preference from article metadata (`og:image` / `twitter:image`) with first-markdown-image fallback
- Local manifest-based idempotency via `.notion-import-manifest.json`
- Dry-run mode for safe previews
- Windows path normalization for spaces, backslashes, and Unicode names
- Retry and rate-limit backoff behavior for transient API errors

## Project structure

```text
src/
  cli/
  electron/
  services/
  shared/
tests/
sample-data/
```

## Setup on Windows

1. Install Node.js 20 or newer.
2. Create a Notion internal integration and copy its secret.
3. Install dependencies:

```powershell
npm install
```

4. Copy `.env.example` to `.env` and fill in your values:

```env
NOTION_API_KEY=ntn_your_internal_integration_secret
NOTION_DATA_SOURCE_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

## Configure a Notion internal integration

1. Open [Notion integrations](https://www.notion.so/profile/integrations).
2. Choose `+ New integration`.
3. Create an internal integration in the workspace where you want to import content.
4. Enable capabilities that allow reading content, inserting content, and uploading files.
5. Copy the integration secret and store it in `NOTION_API_KEY` or paste it into the app UI.

## Share the target data source with the integration

1. Open the destination database in Notion.
2. Click `Share`.
3. Invite your integration to the database.
4. Confirm the integration appears in the database sharing list before importing.

If the integration is not shared with the target data source, the API usually returns a `403` or `404` and the importer will stop with a permission-focused error.

## CLI usage

Build first:

```powershell
npm run build
```

Dry run:

```powershell
node dist/cli/index.js import --root "C:\Docs\MyWiki" --data-source xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx --dry-run
```

Fresh-run behavior is the default. Each import starts by clearing the prior manifest, progress log, and run-state files for that root so runs stay isolated.

Real import:

```powershell
node dist/cli/index.js import --root "C:\Docs\MyWiki" --data-source xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
```

If you do want idempotent reruns that reuse the last manifest and upload cache, opt in explicitly:

```powershell
node dist/cli/index.js import --root "C:\Docs\MyWiki" --data-source xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx --reuse-state
```

You can also use the packaged binary name after install:

```powershell
notion-md-importer import --root "C:\Docs\MyWiki" --data-source xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx --dry-run
```

## Windows launchers

For a simple Windows launcher that imports the current folder and pauses at the end, use [run-notion-import-here.bat](/C:/Users/robsp/Documents/Codex/Notion%20MD%20Import/run-notion-import-here.bat). It reads `NOTION_DATA_SOURCE_ID` from `.env` by default and uses the folder you launched it from as the import root.

If you want a portable copy-and-drop batch file, use [run-import-in-this-folder.bat](/C:/Users/robsp/Documents/Codex/Notion%20MD%20Import/run-import-in-this-folder.bat). You can place that file directly inside any Markdown folder and double-click it there. It uses the batch file's own folder as the import root and the project folder as the importer home.

## Desktop app

Launch the Electron app:

```powershell
npm run start:electron
```

The UI includes:

- Root folder picker
- Target Notion data source ID field
- API key field
- Dry-run toggle
- Progress log
- Summary output

## Dry-run mode

Dry-run mode scans the folder tree, resolves titles, processes Markdown references, and reports what would be created or updated without writing pages or files to Notion and without saving the manifest.

Use it from the CLI with `--dry-run`, or check the `Dry run only` box in the Electron UI.

## Packaging the Electron app for Windows

Build and package:

```powershell
npm run package:win
```

This uses `electron-builder` to produce an NSIS installer under `dist/` or `release/` depending on your local builder output configuration.

## Tests

Run the unit suite:

```powershell
npm test
```

Covered areas:

- Folder traversal
- Title extraction
- Markdown local-reference rewriting
- Manifest persistence and idempotency support
- Windows path normalization

## Notion API approach

The importer uses the current `Notion-Version: 2026-03-11` header and creates rows in a data source using the default template, then immediately synchronizes the row content:

- `POST /v1/pages` with `parent.type = data_source_id` and `template.type = default`
- `PATCH /v1/pages/{page_id}` for row properties and cover updates
- `PATCH /v1/pages/{page_id}/markdown` for content replacement
- Official file upload APIs for local file ingestion

Where the JavaScript SDK does not cleanly expose the newest markdown endpoints, the code uses direct `fetch` requests with the correct headers. File uploads use the official SDK flow because the current SDK already exposes `fileUploads.create()` and `fileUploads.send()`.

## Manifest and rerun behavior

By default, the importer stores its manifest, progress log, and run-state checkpoint under a project-level `.notion-import-state/` directory so your source content folders stay clean. Fresh runs clear the previous files for that root before importing. If you prefer persistent idempotent reruns, use `--reuse-state`.

When state is reused, it tracks:

- Local path
- Content hash
- Notion page ID
- Uploaded file hash to file upload ID mappings
- Parent mapping
- Last import timestamp

You can still override the manifest path explicitly with `--manifest` if needed.

On rerun:

- Unchanged pages are skipped
- Changed pages are updated in place
- Unchanged uploaded files are reused by content hash

## Known limitations and assumptions

- Notion's markdown endpoints are used as the primary content path, but uploaded file IDs are still attached through block APIs. Because of that, image and file references are converted into readable placeholders in the Markdown body and the uploaded assets are inserted as file/image/pdf blocks on the page.
- For v1, renamed or moved files are treated as new local paths. The old Notion page is not automatically archived.
- The implementation uses the small-file upload flow and rejects files larger than 20 MB.
- Folder hierarchy is used for local discovery only; Markdown files are imported as database rows rather than nested Notion pages.

## Troubleshooting

### Permission errors

- Make sure the integration has content capabilities enabled.
- Share the destination data source with the integration.
- Double-check that the data source ID belongs to the same workspace as the integration.

### Missing images or attachments

- Confirm the Markdown path is local and relative to the Markdown file.
- Check that the file exists on disk and is under the small-upload size limit.
- Article cover images may come from `og:image` or `twitter:image` metadata on the source URL rather than the first image visible in the Markdown body.

### Rate limits

- The importer retries `429` and transient `5xx` responses with exponential backoff.
- If you hit heavy rate limits on very large trees, rerun the import after a short pause. Existing manifest entries will allow the rerun to continue safely.
