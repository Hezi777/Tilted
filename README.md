<a id="readme-top"></a>

<h1 align="center">
  <img width="140" height="140" alt="Tilted app icon" src="public/art/icon-512.png" />
  <br />
  <b>Tilted</b>
</h1>

<p align="center">
  A phone-first Hebrew web app for a home poker game: everyone logs their own rebuys, chips are counted against the pot, and the app says who pays whom. No money moves through it.
</p>

<p align="center">
  <img alt="Next.js" src="https://img.shields.io/badge/Next.js_16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white" />
  <img alt="React" src="https://img.shields.io/badge/React_19-61DAFB?style=for-the-badge&logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" />
  <img alt="Tailwind CSS" src="https://img.shields.io/badge/Tailwind_v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" />
  <img alt="Drizzle" src="https://img.shields.io/badge/Drizzle_ORM-C5F74F?style=for-the-badge&logo=drizzle&logoColor=black" />
  <img alt="Neon" src="https://img.shields.io/badge/Neon_Postgres-00E599?style=for-the-badge&logo=neon&logoColor=black" />
  <img alt="Vercel" src="https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white" />
</p>

<p align="center">
  <a href="https://tilted-poker.vercel.app">Live app</a> &nbsp;|&nbsp;
  <a href="#about">About</a> &nbsp;|&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;|&nbsp;
  <a href="#features">Features</a> &nbsp;|&nbsp;
  <a href="#tech-stack">Tech Stack</a> &nbsp;|&nbsp;
  <a href="#getting-started">Getting Started</a> &nbsp;|&nbsp;
  <a href="#status">Status</a>
</p>

---

## About

A few friends put a stake into the pot, chips come out, rebuys happen all night, and at 2am somebody has to work out who pays whom. Tilted is the ledger for that evening. It is **not a gambling product**: there is no betting and no payments, and no money moves through the app. It only says who owes what. The UI is Hebrew and right-to-left, built for one hand on a phone.

Two decisions shape the code:

- **One authorization rule.** A player may write a buy-in or a result only for their own seat, and the host is the single exception. Sign-in is handled by Neon Auth, and the server always takes the actor from the session, never from the client. The rule lives in [`src/lib/authz.ts`](src/lib/authz.ts) as pure functions with unit tests.
- **Money is integer agorot end to end** (100 agorot = 1 shekel). A shekel amount typed on the keypad is converted once, at the edge, and rejected if it is finer than an agora. After that no float touches a total ([`src/lib/money.ts`](src/lib/money.ts)). The database adds `CHECK` constraints, so a zero or negative amount is refused by Postgres and not only by application code.

The original product spec is [docs/poker-night-spec.md](docs/poker-night-spec.md); later decisions are in [docs/v2-plan.md](docs/v2-plan.md).

---

## Architecture

![Tilted architecture: a phone browser talks to the Next.js UI on Vercel, which calls route handlers; the handlers use the settlement engine and Drizzle to read and write Neon Postgres, Neon Auth handles sign-in, the browser builds the WhatsApp text, and a property test exercises the settlement engine](docs/tilted-architecture.svg)

The diagram's source is [docs/tilted-architecture.excalidraw](docs/tilted-architecture.excalidraw): open it at [excalidraw.com](https://excalidraw.com) to edit it, then export it again as `docs/tilted-architecture.svg` (with "Embed scene" off).

---

## Features

| Area | What it does |
|---|---|
| Shared table | Everyone logs their own rebuys from their own phone; the host can log for any seat. The table updates live by polling, from every 1.2 s up to 10 s, and pauses while the tab is hidden |
| One-tap rebuy | The screen updates at once and saves in the background. A toast has an undo button for 5 seconds, and a player can remove their own rebuys while the game is open. The first buy-in cannot be removed |
| Cash-out that must balance | A game cannot be closed until the chips counted match the pot. The host can reconcile a difference by recounting, splitting it across the winners, or assigning it to one player, and the choice is recorded |
| Chip counting | Count by chip denomination (editable chip sets), and the total is converted to agorot |
| Settlement | Who pays whom with at most n-1 transfers, in integers. Each transfer has a paid toggle, so a mis-tap is recoverable |
| Share the night | One tap copies a plain-text Hebrew summary for WhatsApp, with amounts fenced so Hebrew right-to-left text does not scramble them, or shares a summary image |
| Pay by Bit or WhatsApp | The app copies the recipient's phone number for pasting into Bit, or opens a WhatsApp chat with them. It never sends money |
| Friends and lobby | Join with a 4-character room code, an invite link or a friend link. Seated players and friends of the host can watch a game read-only |
| History and streaks | Past games with filters, group stats, head-to-head, and win streaks |
| Table tools | A hand recorder, a hand-rankings sheet, and an odds calculator that runs on the phone |
| Installs to the home screen | PWA manifest, icons and a service worker, plus optional web push notifications |

---

## Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| UI | Tailwind v4, shadcn/ui on Radix, Framer Motion, Sonner, Vaul, Hugeicons. ESLint fails the build on physical-direction classes such as `ml-`, `pr-` and `text-left`, so the layout stays right-to-left |
| Fonts | Assistant and Rubik, from `next/font/google` |
| Auth | Neon Auth (managed Better Auth): email and password, Google, and a 6-digit email code for verification and password reset |
| Database | Neon serverless Postgres with Drizzle ORM and SQL migrations |
| Validation | Zod |
| Push | Web Push (`web-push`) |
| Testing | Vitest, plus integration tests that run against a separate Neon branch |
| Hosting | Vercel |
| Art | Character art and table images are generated ahead of time and committed under `public/art/` (prompts in [docs/art-prompts.md](docs/art-prompts.md)). No model is called while the app runs. Chips are drawn as SVG by [`PokerChip`](src/components/PokerChip.tsx) |

---

## Getting Started

You need Node.js, [pnpm](https://pnpm.io), and a [Neon](https://neon.tech) project with Neon Auth turned on.

```
git clone https://github.com/Hezi777/Tilted.git
cd Tilted
pnpm install
cp .env.example .env.local
```

Fill in `.env.local` (it is git-ignored), then:

```
pnpm db:migrate
pnpm dev
```

### Environment

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Neon connection string (pooled) |
| `DATABASE_URL_DIRECT` | Optional non-pooled URL for migrations; falls back to `DATABASE_URL`. Not in `.env.example` |
| `NEON_AUTH_BASE_URL` | Neon Auth base URL, from the Neon console |
| `NEON_AUTH_COOKIE_SECRET` | Secret for the session cookie (`openssl rand -base64 32`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | Web push keys |
| `TEST_DATABASE_URL` | A throwaway Neon branch for the integration tests. Those tests wipe every table and are skipped when this is unset |
| `ADMIN_EMAILS` | Optional comma-separated emails allowed to use the admin screen |

### Scripts

| Command | Does |
|---|---|
| `pnpm dev` | Development server |
| `pnpm build` | Production build |
| `pnpm verify` | typecheck, lint, test, build. The done signal for any change |
| `pnpm test` | Vitest |
| `pnpm db:generate` | Generate a migration from the schema |
| `pnpm db:migrate` | Apply migrations |

---

## Project Structure

```
src/
  app/         pages and /api route handlers (game, history, group, profile, admin)
  components/  UI: live table, cash-out, settlement, chips, dialogs
  lib/         pure logic: money, settlement, authz, summary text, streaks, odds
  db/          Drizzle schema, queries, integration tests
  hooks/       useLiveGame (live polling)
drizzle/       SQL migrations
docs/          spec, plans, design notes, architecture diagram
public/        PWA files and generated art
```

---

## Status

Tilted is live at [tilted-poker.vercel.app](https://tilted-poker.vercel.app). Money, settlement and authorization are pure code with unit tests; a seeded property test runs the settlement on 500 random balanced games of 2 to 8 players and checks that the nets sum to 0, there are at most n-1 transfers, and nobody pays themselves.

Known gaps, on purpose:

- The settlement is a greedy pass, which is balance-correct and never needs more than n-1 transfers, but it is **not always the smallest possible** number of transfers.
- There is no losing streak: the spec says to ask the group before adding one.

<p align="right">(<a href="#readme-top">back to top</a>)</p>
