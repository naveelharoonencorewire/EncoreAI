# Nudge application tables

The seven tables Nudge writes to, in `datawhispers`, schema `dbo`.

Run these in SSMS. The app's SQL login reads business data, DDL is a separate deliberate step.

| File | What it does |
| --- | --- |
| `001_create_nudge_app_tables.sql` | Creates the tables, indexes and constraints, safe to run twice |
| `002_rename_nudge_app_tables.sql` | Renames tables and everything named after them, prints before it acts |
| `003_drop_nudge_app_tables.sql` | Removes them, refuses to run until you edit a flag |
| `004_add_research_tier.sql` | Adds the source tier column to `Nudge_ResearchFindings`, safe to run twice |
| `005_allow_unknown_research_tier.sql` | Widens that column's check to the seventh tier, safe to run twice |
| `006_typed_turn_revisions.sql` | Adds `SupersededBy` and `SupersededAt` to `Nudge_ConversationMessages`, which keep an edited question and its answer, marked as replaced, safe to run twice |

Run `001`, then `004`, then `005`, then `006`. Every object is guarded, so running any of them twice does nothing the second time. A database without `004` and `005` refuses every research finding the API tries to store, and the API only logs that as a warning. A database without `006` fails every typed question and every conversation read, and `/api/ready` answers 503 with `threads` failed until it's run.

Check `USE datawhispers` is selected first. The scripts do not set the database themselves, so they cannot be run somewhere unintended by accident.

To confirm it worked:

```sql
SELECT name, create_date
FROM sys.tables
WHERE name LIKE 'Nudge[_]%'
ORDER BY name;
```

Seven rows. The escaped underscore matters, without the brackets the pattern also matches the generated `Nudge*` answer tables.

## The tables

| Table | Holds |
| --- | --- |
| `Nudge_ConversationThreads` | One row per conversation |
| `Nudge_ConversationMessages` | One row per turn, written and spoken kept apart |
| `Nudge_ConversationMessageParts` | The typed parts of an answer, and on a thread's latest answer the conversation state (`PartType` `state`, `PartIndex` 1, one per thread) that lets a restart pick the conversation up |
| `Nudge_InteractionLog` | Route, timings and outcome for every question |
| `Nudge_ResearchFindings` | External research with its source URL |
| `Nudge_AnswerFeedback` | Thumbs and comments on an answer |
| `Nudge_VoiceSessions` | One row per voice session |

## Renaming

Edit the mapping block at the top of `002`, run it once to see what it would do, set `@WhatIf = 0`, run it again.

It renames the constraints, defaults and indexes carrying the old name as well, since `sp_rename` leaves those behind.

Afterwards update `../src/data/app-table-names.ts`, the only file in the codebase that spells these names out.

## Notes

The underscore prefix separates these from the generated `Nudge*` answer layer, which is rebuilt on every load.

No audio is stored. `Nudge_VoiceSessions` holds timings, counts and an end reason. The words of a voice session are saved as a conversation with `Channel = 'voice'`, each line a message, and also go to the transcript log file (`NUDGE_TRANSCRIPT_LOG`) and, with the tool arguments, to the voice diagnostics file.

Written and spoken text are separate columns because they differ, dates are spoken as words and item codes as a category while the written form keeps the code as a tap target.

`Nudge_InteractionLog` is independent of the conversation tables so a question that fails before a thread exists still gets logged, which is why `ThreadId` is nullable. `MessageId` is the answer the turn produced. A spoken row is one lookup; a spoken turn with no lookup has a row of its own with `Outcome = 'no_tool'` (or `'error'` if the turn failed) and no `ToolName`. Rows written before 11 November 2026 have no `MessageId`, and the spoken turns before then with no lookup have no row.

## Stopping and editing typed questions

Run `006_typed_turn_revisions.sql` before starting this build on SQL Server; until it's run, `/api/ready` answers 503 and names `threads` as failed. SQLite migrates locally on startup. No production migration is run by the application.

Superseded messages keep their original text and answer parts, with `SupersededBy` identifying the replacement user message and `SupersededAt` recording the edit. Normal reads, counts, source lookups, suggestions and search exclude these rows. The thread counter still increases monotonically for sequence allocation.

The latest typed question has a `before-state` part (index 2) holding the conversation memory from before it was asked, which an edit puts back. Only that question can be edited, so each new typed turn deletes the thread's other `before-state` parts in the same transaction and a thread holds at most one. The latest assistant retains the `state` part used on restart. Messages without a checkpoint cannot be edited. Transcripts are append-only and edited turns identify the replaced user message. Stop records only the displayed text and discards unfinished answer state.
