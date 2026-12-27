# Verify and release Lucet Bible MCP

[The setup page](https://lucetbible.com/mcp) is part of `bible-web`. An [older
guide](https://tuxr.github.io/bible-mcp/) is published from [docs](docs/). The [wiki](https://github.com/tuxr/bible-mcp/wiki) has its own
Git history. The [Worker](src/index.ts) serves discovery at
[the server root](https://mcp.lucetbible.com/) and Streamable HTTP at
`https://mcp.lucetbible.com/mcp`.

## Test the checkout

Use Node 22.19+ and start with a clean install. The first three commands
match [CI](.github/workflows/ci.yml). Coverage reruns the suites.

```sh
npm ci
npm run typecheck
npm test
npm run test:coverage
npx wrangler deploy --dry-run --env ""
```

The smoke test boots a real local Worker, connects the MCP SDK, compares
discovery with the documented tools and prompts, and reads the HTML resource.
It needs no D1 access. For interactive checks, follow [local setup](README.md#develop-locally).
Use `http://127.0.0.1:8792/mcp` in Inspector. A working tool list proves
the transport is up. Use an actual lookup to verify the backend.

## Change a translation or binding

- Production uses the `BIBLE_API` service binding in [wrangler.toml](wrangler.toml).
  The binding takes precedence over `BIBLE_API_URL`, which points at port
  8787 in the local `dev` environment. Keep the production service private.
- The API owner must seed, validate and release new data before MCP advertises
  it. This repository has no D1 migration or seed step. Check `list_translations`,
  a known passage, search and an out-of-coverage request.
- Keep language metadata accurate. Explicit `direction` wins in the reader.
  Without it, the language tag decides, then the script, then the ID `wlc`.
  The recognized languages and scripts are in `src/scripture-contracts.ts`.
  Test both text output and reader layout, including switching back to English.
- Update descriptions, examples, coverage tests, the guide and wiki if needed.
  Keep the Worker version, SDK server version and package version aligned
  when cutting a versioned release.

## Ship and verify

1. Merge the reviewed PR after local checks pass. Workers Builds deploys
   `main`. It skips a merge that changes only `*.md` files or `docs/`.
   Use `npm run deploy` only for an intentional manual deployment.
2. In the Cloudflare dashboard, confirm the new `bible-mcp` deployment
   and check Issues, logs and metrics. Compare `GET /` with the expected
   [metadata](src/index.ts). A cached version string alone cannot identify
   a deployment.
3. Connect an MCP client to the hosted endpoint. Compare `tools/list` and
   `prompts/list` with the root metadata. Then check the relevant rows below.
4. For guide changes, verify the published page, copy button, client switcher
   and links. Verify wiki changes on GitHub separately.

| Check | Expected result |
| --- | --- |
| `list_translations` | The expected editions and language labels appear. |
| `compare_translations` for John 3:16 in BSB, WEB and SBLGNT | Each requested edition is labeled. |
| `get_cross_references` for John 3:16 | Ranked references, previews and attribution. |
| `lookup_lexicon` and `find_word_occurrences` for G25 | A Greek entry and matching verses. |
| `read_bible` for Genesis 1:1 in WLC | Hebrew flows right to left. Switching back to WEB restores left to right. |
| `get_chapter` for John 3 in WLC | A missing-passage error. No silent translation switch. |

For a 429, honor `Retry-After`. If discovery works but requests fail, open
`https://mcp.lucetbible.com/health`. It returns 200 with `ok`, or 503 with
`degraded` when the scripture service cannot be reached or returns an error.
Each Worker isolate caches the result for 10 seconds. If it is degraded,
check the binding and upstream deployment before changing the MCP transport.
For a regression, restore the last known good Worker in Cloudflare and
revert the offending change via PR. A Worker rollback leaves scripture
data, GitHub Pages and wiki history untouched.
