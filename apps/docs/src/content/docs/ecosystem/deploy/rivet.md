---
title: Deploy to Rivet
description: Build and deploy Flue agents as durable Rivet Actors.
---

Use the Rivet target when Flue agents and workflows need durable execution,
actor-local SQLite, and recovery across process replacement.

> **Preview:** This integration currently uses
> [Rivet's Flue fork](https://github.com/rivet-dev/flue) while its generic
> target-authoring and runtime extension APIs are proposed
> [upstream](https://github.com/withastro/flue/discussions/516).

## Configure the target

Install the forked Flue packages under their standard import names, then add
the Rivet integration:

```sh
npm add "@flue/runtime@npm:@rivet-dev/labs-flue-runtime" @rivet-dev/flue rivetkit
npm add --save-dev "@flue/cli@npm:@rivet-dev/labs-flue-cli"
```

```ts title="actors.ts"
import { setup } from 'rivetkit';

export const registry = setup({ use: {} });
```

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

## Build and run

Run locally:

```sh
npx flue dev
```

Build the generated Node server:

```sh
npx flue build
node dist/server.mjs
```

The generated server exposes Flue's public HTTP surface and routes agent and
workflow traffic to Rivet Actors. Agent requests and `dispatch(...)` inputs are
durably admitted before detached execution.

## Deploy

Deploy the generated server to a supported Node or container platform. Rivet
supports managed and self-hosted options including Rivet Compute, Railway,
Kubernetes, AWS ECS, Google Cloud Run, Hetzner, VMs, and custom platforms.

[Choose a Rivet deployment target →](https://rivet.dev/docs/deploy/)

For target-specific runtime behavior, see
[Rivet target](/docs/guide/targets/rivet/).
