---
title: agentOS
description: Give each Flue context a durable agentOS VM and workspace.
package:
  name: '@rivet-dev/agentos-flue'
  href: https://www.npmjs.com/package/@rivet-dev/agentos-flue
---

The agentOS adapter maps each Flue context to an isolated VM with filesystem
and command execution. With the Rivet-backed adapter, reconnecting to the same
context reconnects to the same durable `/workspace`.

> **Preview:** The Rivet-backed adapter currently uses
> [Rivet's Flue fork](https://github.com/rivet-dev/flue). Rivet is working to
> merge the generic target-authoring and runtime extension APIs
> [upstream](https://github.com/withastro/flue/discussions/516).

## Quickstart

Add agentOS to an existing Flue project:

```sh
flue add sandbox agentos
```

## Configure

Install the integrations:

```sh
npm add "@flue/runtime@npm:@rivet-dev/labs-flue-runtime" @rivet-dev/flue @rivet-dev/agentos @rivet-dev/agentos-flue
npm add --save-dev "@flue/cli@npm:@rivet-dev/labs-flue-cli"
```

Create the user-owned actor registry:

```ts title="actors.ts"
import { agentOS, setup } from '@rivet-dev/agentos';

const vm = agentOS();

export const registry = setup({
  use: { vm },
});
```

Configure the Rivet target:

```ts title="flue.config.ts"
import { defineConfig } from '@flue/cli/config';
import { rivet } from '@rivet-dev/flue';

export default defineConfig({
  target: rivet({ actors: './actors.ts' }),
});
```

Create the sandbox module:

```ts title="src/sandboxes/agentos.ts"
// flue-blueprint: sandbox/agentos@1
import { agentOSSandbox } from '@rivet-dev/agentos-flue';
import { registry } from '../../actors';

export const agentos = agentOSSandbox({
  actor: 'vm',
  registry,
});
```

Use it from an agent:

```ts title="src/agents/assistant.ts"
import { createAgent } from '@flue/runtime';
import { agentos } from '../sandboxes/agentos';

export default createAgent(() => ({
  model: 'anthropic/claude-sonnet-5',
  sandbox: agentos,
}));
```

## Runtime model

The adapter derives a stable VM actor key from the Flue context ID. Reusing a
context preserves the VM's `/workspace` filesystem across requests, process
replacement, and actor sleep.

agentOS does not support Cloudflare Workers yet. It works with Node.js, Bun, or
Deno on platforms such as Railway, Kubernetes, or Vercel.

## Options

`agentOSSandbox()` accepts:

| Option     | Required | Description                                                 |
| ---------- | -------- | ----------------------------------------------------------- |
| `actor`    | Yes      | agentOS actor name registered with `setup()`, such as `vm`. |
| `registry` | Yes      | The application registry containing that actor.             |
| `cwd`      | No       | Sandbox working directory. Defaults to `/workspace`.        |
| `params`   | No       | Parameters passed when connecting to a new agentOS actor.   |
| `client`   | No       | Existing client configured for the same registry.           |

For a standalone VM without Rivet Actor orchestration, use
`agentOSCoreSandbox()`. The caller then owns VM persistence and disposal because
Flue's sandbox contract does not currently expose a context-disposal hook.

See [Sandboxes](/docs/guide/sandboxes/) and the
[agentOS Flue guide](https://agentos-sdk.dev/docs/frameworks/flue).
