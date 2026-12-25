# Reviewing changes

Rules for anyone reviewing a pull request here, person or agent. Working rules are
in [AGENTS.md](AGENTS.md).

## Risk level

The change sets the level, not the author. A pull request takes the highest level
that any part of it needs.

| Level | What | Who reviews |
|---|---|---|
| Low | Docs and comments, except tool descriptions, and local development settings that do not reach the deployed app | Two independent reviewers |
| Normal | Everything else | Two independent reviewers |
| High | Rate limits, input limits, access to the private scripture service, deploy settings and CI | Two independent reviewers, and the owner approves the merge |

An independent reviewer did not write the change and starts from the diff, not from
the author's conclusions. An agent's approval never replaces the owner's.

On every pull request, whatever its level, one reviewer is Codex and another is a
fresh Claude subagent that did not write the change. The Claude review covers the
final commit. Answering Codex's findings does not replace it.

## Serious problems in this repository

- Private details in this public repository or in a tool's answer.
- Client data kept in shared state between requests.
- Text from outside shown in the reader without escaping.
- A tool that answers with another translation or passage than the one asked for, without saying so.
- Input, retries or caches without a limit, or a way around the rate limiter.
- A contract, tool description or published catalog that no longer matches what the server does.

## Findings

- Label each finding **Important** (a bug this change adds or makes worse), **Existing** (it was there before) or **Nit**.
- Give the file and line, and what goes wrong with which input. Without that evidence it is a question, not a finding.
- Name the kind of mistake, and look for the same mistake elsewhere in the change.
- Report at most five nits. Skip `src/ext-apps-bundle.ts` and lockfile noise. Check `src/scripture-contracts.ts` only against its source.
- Start with the count of Important findings. If there are none, say so plainly.
- End with APPROVE or REQUEST CHANGES and the exact commit. An approval covers only that commit.

## Rounds

- The author answers every finding: fixed, or not fixed and why.
- Later rounds review only what changed since the last one.
- After three rounds with Important findings still open, stop and rethink the approach with the owner.
- A bug that reached production gets a test that fails without the fix.
