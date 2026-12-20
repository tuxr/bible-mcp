# Lucet Bible MCP

This is a public, read-only MCP Worker. Production gets scripture through
the private `BIBLE_API` binding. Keep client examples on the [hosted MCP
endpoint](README.md). Do not expose a REST URL or point users to a private
repository.

## Workflow

- Use a feature branch and reviewed PR. Merging to `main` deploys the Worker. See [the runbook](RUNBOOK.md) for release checks.
- Use Node 22.13+ and `npm ci`. Run `npm run typecheck` and `npm test`. The tests start an isolated local Worker and need no upstream credentials.
- For a single suite use `node --experimental-strip-types --test src/mcp-handlers.test.ts`. For packaging changes also run `npx wrangler deploy --dry-run --env ""`.
- For interactive testing use [local setup](README.md#develop-locally). Keep the API on port 8787 and MCP on 8792.

## Contracts

- Keep `src/index.ts` a Worker entry point. Reuse the stateless handler per environment, create a fresh `McpServer` per request and keep client IP and other request data out of shared state.
- Register tools and prompts in `src/mcp-server.ts`. Validate inputs with Zod, set accurate annotations, preserve text fallback and use the shared error formatter. Test success, invalid inputs and upstream failure in `src/mcp-handlers.test.ts`.
- Use `src/api-client.ts` for transport, timeouts, retries and caching. Keep the binding first. Bound caches and retries, skip random results and errors, and respect rate limits.
- Keep discovery, [README](README.md), [public guide](docs/index.html), [plugin skill](skills/scripture-lookup/SKILL.md) and [wiki](https://github.com/tuxr/bible-mcp/wiki) aligned. `src/worker-smoke.test.ts` checks the published catalog against SDK discovery.
- In `src/bible-reader-html.ts` escape all five HTML special characters, compare untrusted values via `findByDataset` and bound chapter counts. Preserve keyboard access, touch focus behavior, reduced motion, Hebrew direction and stale-response protection. Run the executable reader tests.
- Follow `src/translation-utils.ts` for language and direction. Tool text is also parsed by the reader. Update both sides and fixtures when formats change.
