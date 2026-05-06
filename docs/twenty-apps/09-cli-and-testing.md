# CLI & Testing

> CLI commands, testing, assets, remotes, and CI.

Source: https://docs.twenty.com/developers/extend/apps/cli-and-testing

## Public assets (`public/` folder)

The `public/` folder at the root stores static files like images, icons, and fonts. These are automatically included in builds, synced during dev mode, and uploaded to the server.

Files in this directory are:
- Publicly accessible once synced
- Available in React components and logic functions
- Used for marketplace metadata (like `logoUrl`)
- Automatically synced during development without requiring restarts

### Accessing public assets with `getPublicAssetUrl`

The `getPublicAssetUrl` helper from `twenty-sdk` retrieves full URLs for files in the `public/` directory, working in both logic functions and front components.

**Logic function example:**

```ts
import { defineLogicFunction, getPublicAssetUrl } from 'twenty-sdk/define';

const handler = async (): Promise<any> => {
  const logoUrl = getPublicAssetUrl('logo.png');
  const response = await fetch(logoUrl);
  const buffer = await response.arrayBuffer();
  return { logoUrl, size: buffer.byteLength };
};
```

**Front component example:**

```tsx
import { defineFrontComponent, getPublicAssetUrl } from 'twenty-sdk/define';

export default defineFrontComponent(() => {
  const logoUrl = getPublicAssetUrl('logo.png');
  return <img src={logoUrl} alt="App logo" />;
});
```

The path is relative to `public/`; both `getPublicAssetUrl('logo.png')` and `getPublicAssetUrl('public/logo.png')` resolve identically.

---

## Using npm packages

Any npm package can be installed and used in logic functions and front components. The build process uses esbuild to inline all dependencies into output files.

### Installing packages

```bash
yarn add axios
```

Then import in your code:

```ts
import { defineLogicFunction } from 'twenty-sdk/define';
import axios from 'axios';

const handler = async (): Promise<any> => {
  const { data } = await axios.get('https://api.example.com/data');
  return { data };
};
```

### How bundling works

Each logic function and front component produces a single self-contained file with inlined dependencies.

- Logic functions run in Node.js where built-in modules (`fs`, `path`, `crypto`, `http`) are available without installation.
- Front components run in Web Workers where Node modules are unavailable — only browser APIs and compatible npm packages work.
- Both environments have `twenty-client-sdk/core` and `twenty-client-sdk/metadata` pre-provided as runtime modules, not bundled.

---

## Testing your app

The SDK provides programmatic APIs for building, deploying, installing, and uninstalling apps from test code. Vitest integration enables end-to-end tests against a real Twenty server.

### Setup

Install dependencies:

```bash
yarn add -D vitest vite-tsconfig-paths
```

Create `vitest.config.ts`:

```ts
import tsconfigPaths from 'vite-tsconfig-paths';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    tsconfigPaths({
      projects: ['tsconfig.spec.json'],
      ignoreConfigErrors: true,
    }),
  ],
  test: {
    testTimeout: 120_000,
    hookTimeout: 120_000,
    include: ['src/**/*.integration-test.ts'],
    setupFiles: ['src/__tests__/setup-test.ts'],
    env: {
      TWENTY_API_URL: 'http://localhost:2020',
      TWENTY_API_KEY: 'your-api-key',
    },
  },
});
```

Create setup file `src/__tests__/setup-test.ts`:

```ts
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { beforeAll } from 'vitest';

const TWENTY_API_URL = process.env.TWENTY_API_URL ?? 'http://localhost:2020';
const TEST_CONFIG_DIR = path.join(os.tmpdir(), '.twenty-sdk-test');

beforeAll(async () => {
  const response = await fetch(`${TWENTY_API_URL}/healthz`);

  if (!response.ok) {
    throw new Error(
      `Twenty server is not reachable at ${TWENTY_API_URL}. ` +
        'Start the server before running integration tests.',
    );
  }

  fs.mkdirSync(TEST_CONFIG_DIR, { recursive: true });

  fs.writeFileSync(
    path.join(TEST_CONFIG_DIR, 'config.json'),
    JSON.stringify({
      remotes: {
        local: {
          apiUrl: process.env.TWENTY_API_URL,
          apiKey: process.env.TWENTY_API_KEY,
        },
      },
      defaultRemote: 'local',
    }, null, 2),
  );
});
```

### Programmatic SDK APIs

The `twenty-sdk/cli` exports functions callable from test code:

| Function       | Description                                 |
| -------------- | ------------------------------------------- |
| `appBuild`     | Build the app and optionally pack a tarball |
| `appDeploy`    | Upload a tarball to the server              |
| `appInstall`   | Install the app on the active workspace     |
| `appUninstall` | Uninstall the app from the active workspace |

Each returns a result object with `success: boolean` and either `data` or `error`.

### Writing an integration test

Full example building, deploying, and installing an app:

```ts
import { APPLICATION_UNIVERSAL_IDENTIFIER } from 'src/application-config';
import { appBuild, appDeploy, appInstall, appUninstall } from 'twenty-sdk/cli';
import { MetadataApiClient } from 'twenty-client-sdk/metadata';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const APP_PATH = process.cwd();

describe('App installation', () => {
  beforeAll(async () => {
    const buildResult = await appBuild({
      appPath: APP_PATH,
      tarball: true,
      onProgress: (message: string) => console.log(`[build] ${message}`),
    });

    if (!buildResult.success) {
      throw new Error(`Build failed: ${buildResult.error?.message}`);
    }

    const deployResult = await appDeploy({
      tarballPath: buildResult.data.tarballPath!,
      onProgress: (message: string) => console.log(`[deploy] ${message}`),
    });

    if (!deployResult.success) {
      throw new Error(`Deploy failed: ${deployResult.error?.message}`);
    }

    const installResult = await appInstall({ appPath: APP_PATH });

    if (!installResult.success) {
      throw new Error(`Install failed: ${installResult.error?.message}`);
    }
  });

  afterAll(async () => {
    await appUninstall({ appPath: APP_PATH });
  });

  it('should find the installed app in the workspace', async () => {
    const metadataClient = new MetadataApiClient();

    const result = await metadataClient.query({
      findManyApplications: {
        id: true,
        name: true,
        universalIdentifier: true,
      },
    });

    const installedApp = result.findManyApplications.find(
      (app: { universalIdentifier: string }) =>
        app.universalIdentifier === APPLICATION_UNIVERSAL_IDENTIFIER,
    );

    expect(installedApp).toBeDefined();
  });
});
```

### Running tests

Ensure your local Twenty server runs, then:

```bash
yarn test
```

Watch mode during development:

```bash
yarn test:watch
```

### Type checking

Run type checking without tests:

```bash
yarn twenty typecheck
```

This executes `tsc --noEmit` and reports errors.

---

## CLI reference

Beyond `dev`, `build`, `add`, and `typecheck`, the CLI provides commands for function execution, log viewing, and app management.

### Executing functions (`yarn twenty exec`)

Run logic functions manually without HTTP, cron, or database triggers:

```bash
# Execute by function name
yarn twenty exec -n create-new-post-card

# Execute by universalIdentifier
yarn twenty exec -u e56d363b-0bdc-4d8a-a393-6f0d1c75bdcf

# Pass a JSON payload
yarn twenty exec -n create-new-post-card -p '{"name": "Hello"}'

# Execute the post-install function
yarn twenty exec --postInstall
```

### Viewing function logs (`yarn twenty logs`)

Stream execution logs for app logic functions:

```bash
# Stream all function logs
yarn twenty logs

# Filter by function name
yarn twenty logs -n create-new-post-card

# Filter by universalIdentifier
yarn twenty logs -u e56d363b-0bdc-4d8a-a393-6f0d1c75bdcf
```

This differs from `yarn twenty server logs`, which shows Docker container logs. `yarn twenty logs` displays app function execution logs from the Twenty server.

### Uninstalling an app (`yarn twenty uninstall`)

Remove your app from the active workspace:

```bash
yarn twenty uninstall

# Skip the confirmation prompt
yarn twenty uninstall --yes
```

---

## Managing remotes

A remote is a Twenty server your app connects to. The scaffolder creates one automatically; you can add more or switch between them.

```bash
# Add a new remote (opens browser for OAuth login)
yarn twenty remote add

# Connect to a local Twenty server (auto-detects port 2020 or 3000)
yarn twenty remote add --local

# Add a remote non-interactively (useful for CI)
yarn twenty remote add --api-url https://your-twenty-server.com --api-key $TWENTY_API_KEY --as my-remote

# List all configured remotes
yarn twenty remote list

# Switch the active remote
yarn twenty remote switch <name>
```

Credentials are stored in `~/.twenty/config.json`.

---

## CI with GitHub Actions

The scaffolder generates a ready-to-use workflow at `.github/workflows/ci.yml`. It runs integration tests automatically on every `main` push and pull requests.

The workflow:

1. Checks out your code
2. Spins up a temporary Twenty server using the `twentyhq/twenty/.github/actions/spawn-twenty-docker-image` action
3. Installs dependencies with `yarn install --immutable`
4. Runs `yarn test` with environment variables injected from action outputs

```yaml
name: CI

on:
  push:
    branches:
      - main
  pull_request: {}

env:
  TWENTY_VERSION: latest

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4

      - name: Spawn Twenty instance
        id: twenty
        uses: twentyhq/twenty/.github/actions/spawn-twenty-docker-image@main
        with:
          twenty-version: ${{ env.TWENTY_VERSION }}
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Enable Corepack
        run: corepack enable

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version-file: '.nvmrc'
          cache: 'yarn'

      - name: Install dependencies
        run: yarn install --immutable

      - name: Run integration tests
        run: yarn test
        env:
          TWENTY_API_URL: ${{ steps.twenty.outputs.server-url }}
          TWENTY_API_KEY: ${{ steps.twenty.outputs.access-token }}
```

No secrets configuration is needed — the action starts an ephemeral Twenty server in the runner and outputs connection details. GitHub provides the `GITHUB_TOKEN` automatically.

To pin a specific Twenty version instead of `latest`, change the `TWENTY_VERSION` environment variable.
