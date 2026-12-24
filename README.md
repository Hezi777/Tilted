<p align="center">
  <img src="public/art/icon-512.png" width="96" alt="Tilted app icon">
</p>

<h1 align="center">Tilted</h1>

<p align="center">
  The ledger for a home poker night: who bought in, who cashed out, and who pays whom.
</p>

<p align="center">
  <a href="https://tilted-poker.vercel.app">Live app</a> ·
  <a href="docs/poker-night-spec.md">Product spec</a> ·
  <a href="docs/design-system.md">Design system</a>
</p>

![Tilted link preview with the app name and logo](public/art/og.jpg)

Rebuys happen all night, and at 2am somebody has to work out who owes what. With Tilted, everyone logs their own rebuys from their phone, the chips are counted against the pot, and the app works out who pays whom.

It is a Hebrew, right-to-left web app built for one hand on a phone. It is not a gambling product: there is no betting, and no money moves through it.

## Features

- **Shared live table.** Players log their own rebuys, and the host can log for anyone. One tap, with undo.
- **A cash-out that must balance.** A game can't close until the counted chips match the pot.
- **Settlement.** Who pays whom in at most n-1 transfers, each with a paid toggle.
- **Share the night.** A Hebrew summary for WhatsApp, as text or an image.
- **Friends and history.** Room codes, invite links, group stats, head-to-head and win streaks.
- **Table tools.** Hand recorder, hand rankings, chip counting and an odds calculator that runs on the phone.
- **Installs to the home screen**, with optional push notifications.

## Quick start

You need Node.js, [pnpm](https://pnpm.io) and a [Neon](https://neon.tech) project with Neon Auth turned on.

```bash
git clone https://github.com/Hezi777/Tilted.git
cd Tilted
pnpm install
cp .env.example .env.local   # fill in the values below
pnpm db:migrate
pnpm dev
```

<details>
<summary>Environment variables</summary>

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon connection string (pooled) |
| `DATABASE_URL_DIRECT` | Optional direct URL for migrations. Falls back to `DATABASE_URL` |
| `NEON_AUTH_BASE_URL` | Neon Auth base URL, from the Neon console |
| `NEON_AUTH_COOKIE_SECRET` | Session cookie secret (`openssl rand -base64 32`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web push keys |
| `TEST_DATABASE_URL` | A throwaway Neon branch. The integration tests wipe every table in it, and are skipped when it is unset |
| `ADMIN_EMAILS` | Optional, comma-separated. Who may open the admin screen |

</details>

Run `pnpm verify` before a change is done. It runs the type check, lint, tests and build.

## How it works

![Tilted architecture: a phone browser talks to Next.js on Vercel, whose route handlers use the settlement engine and Drizzle to read and write Neon Postgres](docs/tilted-architecture.svg)

- **Money is integer agorot from end to end.** A typed shekel amount is converted once, at the edge, so no float touches a total ([`money.ts`](src/lib/money.ts)). Postgres `CHECK` constraints refuse zero and negative amounts too.
- **One authorization rule.** A player writes only to their own seat. The host is the single exception.
- **Settlement is property-tested** on 500 random balanced games of 2 to 8 players: the nets sum to zero, transfers never exceed n-1, and nobody pays themselves. It is a greedy pass, so the result always balances but isn't always the smallest possible number of transfers.

## Tech stack

Next.js 16, React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Drizzle ORM, Neon Postgres and Neon Auth, Zod, Web Push, Vitest. Hosted on Vercel.

## Project structure

```
src/app/         pages and API route handlers
src/components/  live table, cash-out, settlement, chips, dialogs
src/lib/         pure logic: money, settlement, authorization, odds
src/db/          Drizzle schema, queries, integration tests
drizzle/         SQL migrations
docs/            spec, plans, design notes, diagrams
```
