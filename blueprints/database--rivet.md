---
{ "kind": "database", "version": 1, "website": "https://rivet.dev" }
---

# Use Rivet as Flue's Database

## Goal

Configure the Rivet target so Flue runtime state is stored in actor-local
SQLite. Rivet persistence is target-owned; this blueprint must not generate a
`db.ts` or pretend Rivet is a standalone Node `PersistenceAdapter`.

## Inspect the project

Read local instructions and detect the package manager. Inspect
`flue.config.*`, the selected target, the source-root, and any existing
`actors.ts` or `db.ts`.

If `db.ts` already exists, stop before changing the target. Explain that the
Rivet target does not consume that adapter and ask how the existing Flue state
should be migrated. Never delete or silently strand the existing database.

## Install

Until Flue's generic target APIs ship upstream, install the Rivet-maintained
fork packages under the standard `@flue/*` names:

```sh
npm add "@flue/runtime@npm:@rivet-dev/labs-flue-runtime" @rivet-dev/flue rivetkit
npm add --save-dev "@flue/cli@npm:@rivet-dev/labs-flue-cli"
```

Use the project's package manager rather than copying these npm commands
blindly.

## Create the registry

Create a project-root `actors.ts` only when the project does not already have
one:

```ts title="actors.ts"
import { setup } from 'rivetkit';

export const registry = setup({ use: {} });
```

Preserve existing actors and registry configuration when the file already
exists.

## Configure the target

Set the Flue target to Rivet:

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

Preserve unrelated root and output settings. The generated target adds its
agent, workflow, and run-registry actors to the exported registry.

## Storage semantics

Rivet Actor SQLite stores conversations, attachments, submissions, turn
journals, workflow runs, and event streams. Each actor is one transaction and
single-writer boundary. There is no cross-actor transaction; external side
effects must be retry-safe.

## Verify

1. Typecheck the project.
2. Run `npx flue build`.
3. Run `npx flue dev` and make one deterministic request.
4. Restart the process and verify the same actor state remains available.

Tell the user that no `db.ts` was created because persistence is supplied by
the Rivet target.

## Upgrade Guide

### Version 1 — 2026-07-22

Initial version.
