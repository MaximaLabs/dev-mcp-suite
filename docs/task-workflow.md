# Task-linked notes and unfinished journal work

Local v3.8 backlog implementation. No network provider, database migration, or extra dependency is required.

## Automatic project-memory links

`memory_save`, `memory_recall`, `memory_link`, and `memory_graph` refresh the current project's graph. Two notes get bidirectional links when they share either:

- A nonempty tag, compared after trimming and lowercasing.
- The same project and task ID in a leading `[KODE][project][task-id]` title prefix. Agent codes can differ, so `[BE][demo][fix-42]` and `[QA][demo][fix-42]` link. Project and task IDs are case-sensitive, exact matches.

Automatic links use stable note IDs, not titles, so duplicate titles do not create ambiguous targets. Explicit body `[[wikilinks]]` are retained and not duplicated. Backlinks are refreshed. Derived links are recalculated rather than written into note bodies, so removed tags or notes do not leave permanent generated links.

Legacy notes need no prefix and can still link by tags. Notes without tags or prefixes retain explicit-link behavior. Linking stays within the current vault project, not across project folders. Dense shared tags can produce a dense graph; pair comparison is quadratic in the number of notes in that project.

## Optional title guard

Set the environment of each server process you want to guard:

```json
{
  "env": {
    "DEV_MCP_REQUIRE_PREFIX": "1"
  }
}
```

The flag is **off by default**. `1`, `true`, `yes`, and `on` enable it (case-insensitive, surrounding whitespace ignored). Restart the server after changing its environment. `.env.example` is a reference, not a file automatically loaded by these servers.

With the flag enabled, `memory_save` and `journal_log` reject titles not beginning with `[KODE][project][task-id]` before writing data. The code contains letters, digits, underscores or hyphens. Project and task ID must be nonempty with no whitespace or brackets. For example:

```text
[BE][demo][fix-42] Connection timeout handling
```

Existing records remain readable. The guard does not rename old records or validate unrelated handoff, daily-note or swarm inputs. Session imports call `memory_save` internally and therefore inherit the guard.

## Unfinished START detection

Call `journal_stale_tasks` with optional `dir`. It reads the full saved journal for that directory and lists prefixed START tasks without a later DONE or BLOCKED. It does not write or close anything. Here, "stale" means unfinished, not older than a time threshold.

Statuses can be passed in `type` (`start`, `done`, `blocked`; legacy `blocker` also closes work), or as the first word after the title prefix:

```text
[BE][demo][fix-42] START
[QA][demo][fix-42] DONE
```

A title status takes precedence over `type`, matching existing journals that use `type: note` with START/DONE in the title. Matching uses the project/task ID, not the agent code or the rest of the title. Entries are processed in append order, even when timestamps were backdated. Repeated STARTs collapse to the latest start; a new START after closure reopens the task. Legacy unprefixed entries are ignored because they have no reliable task identity.

## Verification

```bash
NO_NETWORK=1 node run-tests.mjs
```

Workflow coverage includes default-off and enabled guards, rejection before persistence, tag and task links, exact project/task isolation, duplicate titles, explicit-link retention, backlink refresh, idempotence, status markers, reopen/closure, directory isolation, and journals longer than 10,000 entries.
