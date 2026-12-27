# Lucet Bible MCP

This is a public, read-only MCP Worker. Production gets scripture through
the private `BIBLE_API` binding. Keep client examples on the [hosted MCP
endpoint](README.md). Do not expose a REST URL or point users to a private
repository.

## Workflow

- Use a feature branch and reviewed PR. Merging to `main` deploys the Worker, unless every changed file is a `*.md` file or in `docs/`. See [the runbook](RUNBOOK.md) for release checks.
- Review and describe pull requests as [REVIEW.md](REVIEW.md) says. It sets the risk levels and when the owner must approve.
- Use Node 22.19+ and `npm ci`. Run `npm run typecheck` and `npm test`. The tests start an isolated local Worker and need no upstream credentials.
- For a single suite use `node --experimental-strip-types --test src/mcp-handlers.test.ts`. For packaging changes also run `npx wrangler deploy --dry-run --env ""`.
- For interactive testing use [local setup](README.md#develop-locally). Keep the API on port 8787 and MCP on 8792.

## Contracts

- Keep `src/index.ts` a Worker entry point. Reuse the stateless handler per environment, create a fresh `McpServer` per request and keep client IP and other request data out of shared state.
- Register tools and prompts in `src/mcp-server.ts`. Validate inputs with Zod, set accurate annotations, preserve text fallback and use the shared error formatter. Test success, invalid inputs and upstream failure in `src/mcp-handlers.test.ts`.
- Use `src/api-client.ts` for transport, timeouts, retries and caching. Keep the binding first. Bound caches and retries, skip random results and errors, and respect rate limits.
- Keep discovery, [README](README.md), [setup page](https://lucetbible.com/mcp) (`src/pages/mcp.astro` in `bible-web`), [older guide](docs/index.html), [plugin skill](skills/scripture-lookup/SKILL.md) and [wiki](https://github.com/tuxr/bible-mcp/wiki) aligned. `src/worker-smoke.test.ts` checks the published catalog against SDK discovery.
- In `src/bible-reader-html.ts` escape all five HTML special characters, compare untrusted values via `findByDataset` and bound chapter counts. Preserve keyboard access, touch focus behavior, reduced motion, Hebrew direction and stale-response protection. Run the executable reader tests.
- Follow `src/translation-utils.ts` for language and direction. The reader gets passages, translations and books only from `structuredContent`. The text of `list_translations` and `list_books` is for clients. When the structured format changes, update the tool, the reader's helpers in `BIBLE_READER_INLINE_UTILS` and the fixtures. Those helpers repeat the right-to-left languages and scripts of `src/scripture-contracts.ts`. When that file changes, update them too. `src/translation-utils.test.ts` runs the helpers and fails if the lists differ.
- Do not edit `src/scripture-contracts.ts` here. It is an exact copy of `src/lib/scripture-contracts.ts` in `bible-api`. Change it there, then copy it over and update the version in `src/scripture-contracts.test.ts`.
- Do not edit `src/ext-apps-bundle.ts`. After upgrading `@modelcontextprotocol/ext-apps`, run `npm run bundle:reader-sdk`.
