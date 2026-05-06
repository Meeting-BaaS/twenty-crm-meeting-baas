# Architecture (Building Apps)

> How Twenty apps work — sandboxing, lifecycle, and the building blocks.

Source: https://docs.twenty.com/developers/extend/apps/building

Twenty apps are TypeScript packages that extend your workspace with custom objects, logic, UI components, and AI capabilities. They run on the Twenty platform with full sandboxing and permission controls.

## How apps work

An app is a collection of **entities** declared using `defineEntity()` functions from the `twenty-sdk` package. The SDK detects these declarations via AST analysis at build time and produces a **manifest** — a complete description of what your app adds to a workspace.

```
your-app/
├── src/
│   ├── application-config.ts    ← defineApplication (required, one per app)
│   ├── roles/                   ← defineRole
│   ├── objects/                 ← defineObject
│   ├── fields/                  ← defineField
│   ├── logic-functions/         ← defineLogicFunction
│   ├── front-components/        ← defineFrontComponent
│   ├── skills/                  ← defineSkill
│   ├── agents/                  ← defineAgent
│   ├── views/                   ← defineView
│   ├── navigation-menu-items/   ← defineNavigationMenuItem
│   └── page-layouts/            ← definePageLayout
├── public/                      ← Static assets (images, icons)
└── package.json
```

**Note:** File organization is up to you. Entity detection is AST-based — the SDK finds `export default defineEntity(...)` calls regardless of where the file lives. The folder structure above is a convention, not a requirement.

## Entity types

| Entity                   | Purpose                                   | Docs                                            |
| ------------------------ | ----------------------------------------- | ----------------------------------------------- |
| **Application**          | App identity, permissions, variables      | [Data Model](./03-data-model.md)                |
| **Role**                 | Permission sets for objects and fields     | [Data Model](./03-data-model.md)                |
| **Object**               | Custom data tables with fields            | [Data Model](./03-data-model.md)                |
| **Field**                | Extend existing objects, define relations  | [Data Model](./03-data-model.md)                |
| **Logic Function**       | Server-side TypeScript with triggers      | [Logic Functions](./04-logic-functions.md)       |
| **Front Component**      | Sandboxed React UI in Twenty's page       | [Front Components](./05-front-components.md)     |
| **Skill**                | Reusable AI agent instructions            | [Skills & Agents](./06-skills-and-agents.md)     |
| **Agent**                | AI assistants with custom prompts         | [Skills & Agents](./06-skills-and-agents.md)     |
| **View**                 | Pre-configured record list views          | [Layout](./08-layout.md)                         |
| **Navigation Menu Item** | Custom sidebar entries                    | [Layout](./08-layout.md)                         |
| **Page Layout**          | Custom record page tabs and widgets       | [Layout](./08-layout.md)                         |

## Sandboxing

* **Logic functions** run in isolated Node.js processes on the server. They only access data through the typed API client, scoped to the app's role permissions.
* **Front components** run in Web Workers using Remote DOM — sandboxed from the main page but rendering native DOM elements (not iframes). They communicate with Twenty via a message-passing host API.
* **Permissions** are enforced at the API level. The runtime token (`TWENTY_APP_ACCESS_TOKEN`) is derived from the role defined in `defineApplication()`.

## App lifecycle

```
┌─────────────────────────────────────────────────────────┐
│ Development                                             │
│   npx create-twenty-app → yarn twenty dev (live sync)   │
├─────────────────────────────────────────────────────────┤
│ Build & Deploy                                          │
│   yarn twenty build → yarn twenty deploy                │
├─────────────────────────────────────────────────────────┤
│ Install flow                                            │
│   upload → [pre-install] → metadata migration →         │
│   generate SDK → [post-install]                         │
├─────────────────────────────────────────────────────────┤
│ Publish                                                 │
│   npm publish → appears in Twenty marketplace           │
└─────────────────────────────────────────────────────────┘
```

* **`yarn twenty dev`** — watches your source files and live-syncs changes to a connected Twenty server. The typed API client is regenerated automatically when the schema changes.
* **`yarn twenty build`** — compiles TypeScript, bundles logic functions and front components with esbuild, and produces a manifest.
* **Pre/post-install hooks** — optional logic functions that run during installation. See [Logic Functions](./04-logic-functions.md) for details.

## Next steps

- [Data Model](./03-data-model.md) — Define objects, fields, roles, and relations.
- [Logic Functions](./04-logic-functions.md) — Server-side functions with HTTP, cron, and event triggers.
- [Front Components](./05-front-components.md) — Sandboxed React components inside Twenty's UI.
- [Layout](./08-layout.md) — Views, navigation items, and record page layouts.
- [Skills & Agents](./06-skills-and-agents.md) — AI skills and agents with custom prompts.
- [CLI & Testing](./09-cli-and-testing.md) — CLI commands, testing, assets, remotes, and CI.
- [Publishing](./07-publishing.md) — Deploy to a server or publish to the marketplace.
