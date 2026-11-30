# 𝑅𝐸𝑍𝐸 BOT

بوت واتساب عربي ولوحة تحكم خاصة لإدارة الجلسة والاتصال.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — تشغيل API والاتصال (منفذ 8080)
- `pnpm --filter @workspace/reze-bot run dev` — تشغيل لوحة التحكم
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required secrets: `DASHBOARD_PASSWORD`, `SESSION_SECRET`
- Required env: `DATABASE_URL` — PostgreSQL connection string

## Stack

- pnpm workspaces, Node.js 24.x, TypeScript 5.9, ES Modules
- API: Express 5
- DB: PostgreSQL + Drizzle ORM; WhatsApp session data is encrypted at rest
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)
- Realtime dashboard: Socket.IO

## Where things live

- `artifacts/api-server/src/reze/` — WhatsApp lifecycle, session storage and dashboard authentication
- `artifacts/api-server/src/routes/dashboard.ts` — protected dashboard actions
- `artifacts/reze-bot/` — Arabic RTL control panel
- `config/settings.js` and `database/settings.json` — bot identity and defaults
- `assets/reze/` — images for future bot messages
- `lib/api-spec/openapi.yaml` — API contract source

## Architecture decisions

- Use stable Baileys 6.x APIs; do not bypass Replit's package security block.
- Dashboard controls use short-lived sessions, same-site cookies and CSRF tokens.
- PostgreSQL advisory lock ensures only one process owns the WhatsApp connection.
- The restart control recreates the WhatsApp socket, not the Node process.

## Product

The dashboard authenticates the owner, shows connection state and QR in real time, and manages disconnect, reconnect and confirmed session reset.

## User preferences

- Do not begin later development phases until the user approves.
- Do not claim WhatsApp connection is working until an actual QR login is tested.

## Gotchas

- The Replit Socket Security Policy blocks Baileys 6.7.21 and 6.7.18 downloads with a Critical CVE policy; no alternate source or bypass is allowed.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
