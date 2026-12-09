# DDD Discovery Canvas

Interactive forms for designing event-driven microservices using Domain-Driven Design tactical patterns.

Based on [DDD-crew](https://github.com/ddd-crew) canvas formats, adapted for the [DigiTFactory](https://github.com/Ekstrem/Hive) / Hive.SeedWorks stack.

## 5 Artifacts

| # | Canvas | Purpose | Input |
|---|--------|---------|-------|
| 1 | **Bounded Context Canvas** | Strategic: what does the context do | Business requirements |
| 2 | **Aggregate Design Canvas** | Tactical: how is the aggregate structured | BC Canvas |
| 3 | **Command API** | Write-side: POST endpoints, Request DTO | Aggregate commands (§6) |
| 4 | **Materialized Views** | Projections: event → read store tables | Aggregate events (§7) |
| 5 | **Query API** | Read-side: GET endpoints, Response DTO | Materialized Views |

Each canvas exports to a `.md` file following the EDM skill templates.

## Quick start

```bash
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

Click **⚡ Демо (Chat)** to load the reference Chat project data into all 5 canvases.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start dev server (Vite) |
| `npm run lint` | Lint `src/` (ESLint) — only defect rules, no style rules |
| `npm run build` | Production build → `dist/` |
| `npm run preview` | Preview production build |
| `npm test` | Run tests (Vitest) |
| `npm run test:watch` | Run tests in watch mode |

### Lint (FE-008)

`eslint.config.js` включает только правила, ловящие реальные дефекты: неиспользуемые импорты/переменные
(`ignoreRestSiblings` для идиомы «убрать поля»), неопределённые переменные, правила хуков
(`react-hooks/rules-of-hooks`), fast-refresh-совместимость файлов. Стилевых правил нет —
они не добавляются без отдельного решения. Перед коммитом: `npm run lint && npm test && npm run build`.

## Project structure

```
src/
├── canvases/            ← 5 page-level canvas components
│   ├── BoundedContextCanvas.jsx
│   ├── AggregateCanvas.jsx
│   ├── CommandApiCanvas.jsx
│   ├── MaterializedViewsCanvas.jsx
│   └── QueryApiCanvas.jsx
├── components/          ← shared UI primitives
│   ├── Section.jsx      ← colored card (DDD-crew style)
│   ├── Input.jsx
│   ├── TextArea.jsx
│   ├── Radio.jsx
│   ├── DynTable.jsx     ← editable table with add/remove rows
│   └── DynList.jsx      ← editable list with add/remove items
├── lib/
│   ├── markdown/        ← pure functions: state → .md string
│   │   ├── bc.js
│   │   ├── agg.js
│   │   ├── cmd.js
│   │   ├── mv.js
│   │   └── query.js
│   ├── schema.js        ← initial state factories for each canvas
│   ├── demo-data.js     ← pre-filled Chat reference data
│   ├── uid.js           ← short unique ID generator
│   └── download.js      ← browser file download helper
├── __tests__/
│   └── markdown.test.js ← 20+ tests for MD generators
├── App.jsx              ← shell: tabs, toolbar, export
├── main.jsx             ← React entry
└── index.css            ← Tailwind directives
```

## Architecture for backend integration

Every canvas stores its data as a plain JSON object in `useState`. To connect a backend:

1. Replace `useState(initBC)` with a fetch + state hook (e.g. `useSWR('/api/canvas/bc')`)
2. Add auto-save on `setData` (debounced PUT/PATCH)
3. The `*ToMd()` functions in `lib/markdown/` remain pure — call them server-side or client-side

The JSON schema for each canvas is implicitly defined by the `init*()` factories in `lib/schema.js`.

## Stack

- **Vite** — build tool
- **React 18** — UI
- **Tailwind CSS 3** — styling
- **Vitest** — testing

## License

MIT
