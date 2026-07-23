---
title: Rivet
description: Store Flue runtime state in durable Rivet Actor SQLite.
package:
  name: '@rivet-dev/flue'
  href: https://www.npmjs.com/package/@rivet-dev/flue
---

Rivet gives every Flue agent instance and workflow run actor-local SQLite
storage. This persistence is built into the Rivet target rather than exposed as
a standalone Node `db.ts` adapter.

> **Preview:** This integration currently uses
> [Rivet's Flue fork](https://github.com/rivet-dev/flue). Rivet is working to
> merge the generic target-authoring and runtime extension APIs
> [upstream](https://github.com/withastro/flue/discussions/516).

## Quickstart

Configure Rivet-backed persistence with the Rivet database blueprint:

```sh
flue add database rivet
```

## Overview

The blueprint installs and configures the `@rivet-dev/flue` target. It creates
a user-owned `actors.ts` registry when one does not exist and updates
`flue.config.ts` to call `rivet(...)`.

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

The target stores:

- canonical agent conversation streams and immutable attachments;
- accepted direct and dispatched submissions;
- submission attempts and durable turn journals;
- workflow-run records and persistent event streams;
- the run index used by `/runs` and `listRuns()`.

## Target-owned database

Rivet is different from Flue's Node database adapters:

| Node database adapter                               | Rivet target database                           |
| --------------------------------------------------- | ----------------------------------------------- |
| Default-exports `PersistenceAdapter` from `db.ts`   | Configured through `target: rivet(...)`         |
| One database can be shared by several Node replicas | State is partitioned by Rivet Actor identity    |
| The Node process coordinates active execution       | Rivet provides the single-writer actor boundary |

Do not create `db.ts` for a Rivet-target project. If a project already has one,
decide how its existing Flue state will be migrated before switching targets;
the blueprint must not delete or silently ignore it.

There is no transaction spanning multiple actors. This matches other
actor-model deployments: one actor transaction is atomic, while tool calls and
cross-actor side effects must remain retry-safe.

See [Rivet target](/docs/guide/targets/rivet/) and
[Data Persistence API](/docs/api/data-persistence-api/).
