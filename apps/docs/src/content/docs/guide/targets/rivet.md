---
title: Rivet
description: Run Flue agents and workflows as durable Rivet Actors.
---

The Rivet target maps every Flue agent instance and workflow run to a durable
Rivet Actor. Flue keeps its normal HTTP and streaming APIs while Rivet owns
execution placement, lifecycle, and actor-local SQLite.

> **Preview:** This integration currently uses
> [Rivet's Flue fork](https://github.com/rivet-dev/flue). Rivet is working to
> merge the generic target-authoring and runtime extension APIs
> [upstream](https://github.com/withastro/flue/discussions/516).

## Install

Until the extension APIs ship upstream, install the Rivet-maintained Flue
packages under the standard `@flue/*` import names:

```sh
npm add "@flue/runtime@npm:@rivet-dev/labs-flue-runtime" @rivet-dev/flue rivetkit
npm add --save-dev "@flue/cli@npm:@rivet-dev/labs-flue-cli"
```

Create `actors.ts`:

```ts title="actors.ts"
import { setup } from 'rivetkit';

export const registry = setup({ use: {} });
```

Configure the target:

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

The generated Flue server adds its agent and workflow actors to the
user-created registry.

## Runtime model

Each agent instance has one durable execution home. Direct requests and
`dispatch(...)` inputs use the same durable admission path, so accepted work
can resume after interruption. Each workflow invocation receives its own actor
identity and persistent event stream.

Rivet Actor SQLite stores Flue's canonical conversation streams, attachments,
submissions, turn journals, workflow-run records, and event streams. The target
provides this storage automatically; do not add a Node `db.ts` alongside it.
See [Rivet as a database](/docs/ecosystem/databases/rivet/) for details.

## Local development

Use the normal Flue commands:

```sh
npx flue dev
npx flue build
```

The public API remains compatible with the Node and Cloudflare targets:

- `POST /agents/:name/:id`
- `GET /agents/:name/:id`
- `POST /workflows/:name`
- `GET /runs/:runId`

See [Deploy to Rivet](/docs/ecosystem/deploy/rivet/) for production options.
