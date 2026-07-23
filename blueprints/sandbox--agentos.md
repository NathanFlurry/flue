---
{ "kind": "sandbox", "version": 1, "website": "https://agentos-sdk.dev" }
---

# Add an agentOS Sandbox to Flue

## Goal

Configure agentOS as a Flue sandbox. The default integration uses one durable
agentOS Rivet Actor per Flue context and exposes `/workspace` as the sandbox
filesystem.

## Inspect the project

Read local instructions, detect the package manager and source-root, and
inspect `flue.config.*`, project-root `actors.ts`, existing sandbox modules,
and the target. Preserve existing actors and registry options.

If the project has an existing sandbox implementation for the agent being
changed, confirm before replacing it.

## Install

Install the Rivet target and agentOS adapter:

```sh
npm add "@flue/runtime@npm:@rivet-dev/labs-flue-runtime" @rivet-dev/flue @rivet-dev/agentos @rivet-dev/agentos-flue
npm add --save-dev "@flue/cli@npm:@rivet-dev/labs-flue-cli"
```

Use the project's package manager.

## Register agentOS

Create or update project-root `actors.ts`:

```ts title="actors.ts"
import { agentOS, setup } from '@rivet-dev/agentos';

const vm = agentOS();

export const registry = setup({
  use: { vm },
});
```

If a registry already exists, add `vm` to its `use` object without replacing
other actors.

Set `flue.config.*` to use the same registry:

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

Preserve unrelated configuration fields.

## Create the sandbox module

Create `<source-root>/sandboxes/agentos.ts`. Its first generated line must be:

```ts
// flue-blueprint: sandbox/agentos@1
```

Import `registry` with the correct relative path for the project's source-root:

```ts title="<source-root>/sandboxes/agentos.ts"
// flue-blueprint: sandbox/agentos@1
import { agentOSSandbox } from '@rivet-dev/agentos-flue';
import { registry } from '../../actors';

export const agentos = agentOSSandbox({
  actor: 'vm',
  registry,
});
```

Update the selected agent to use the exported factory:

```ts
import { agentos } from '../sandboxes/agentos';

export default createAgent(() => ({
  model: 'anthropic/claude-sonnet-5',
  sandbox: agentos,
}));
```

## Runtime semantics

The adapter derives a stable actor key from the Flue context ID. Reusing a
context reconnects to the same durable `/workspace`. The registry starts
lazily and is shared by sessions.

agentOS does not support Cloudflare Workers yet. It works with Node.js, Bun, or
Deno on platforms such as Railway, Kubernetes, or Vercel.

## Verify

1. Typecheck the project.
2. Run `npx flue build`.
3. Run a deterministic sandbox operation that writes and reads a file.
4. Restart and verify the same context sees the file.

## Upgrade Guide

### Version 1 — 2026-07-22

Initial version.
