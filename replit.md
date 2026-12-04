# Mrnflix — Netflix Subscription Management Bot + Admin Dashboard

## Overview
A Telegram bot + web admin dashboard for managing Netflix shared-account subscribers. Built for Arabic-speaking operators (Algeria/MENA region).

## Architecture

### Artifacts
- **`artifacts/api-server`** — Express.js API server (port from env `PORT`, base path `/api`)
- **`artifacts/admin-dashboard`** — React + Vite admin dashboard (base path `/`)

### Shared Libraries
- **`lib/db`** — Drizzle ORM + PostgreSQL schema
- **`lib/api-spec`** — OpenAPI spec for the API
- **`lib/api-client-react`** — Generated React Query hooks
- **`lib/api-zod`** — Generated Zod schemas

## Database Schema
- **`subscribers`** table: `id` (Telegram user ID, bigint PK), `name`, `email`, `profileName`, `expiryDate`, `createdAt`, `updatedAt`
- **`customer_portal_access`** table: per-subscriber access-token hash and short-lived Netflix code/link cache for the Netlify customer portal

## API Endpoints
- `GET    /api/healthz` — Health check
- `POST   /api/bot/webhook` — Telegram bot webhook + Instaddr email-to-code forwarding
- `GET    /api/subscribers` — List all subscribers
- `GET    /api/subscribers/:id` — Get one subscriber
- `PATCH  /api/subscribers/:id` — Update subscriber (email, profileName, expiryDate)
- `DELETE /api/subscribers/:id` — Delete subscriber
- `POST   /api/subscribers/check-expiry` — Trigger expiry notifications manually
- `POST   /api/subscribers/admin-digest` — Trigger admin digest manually
- `POST   /api/bot-panel/subscribers/customer-portal-link` — Create or rotate a customer's private portal link
- `GET    /api/customer-portal` — Read current code state using the private portal token

## Bot Features
- Users register on `/start` (saved to DB)
- Users check their subscription status via `📋 حالتي`
- Netflix verification codes forwarded automatically from Instaddr email webhook
- Admins can manage subscribers, search by name, assign email/profile/expiry via Telegram inline keyboards
- Daily cron: expiry notifications at 10:00 AM (3 days and 1 day warnings)
- Daily cron: admin digest at 10:30 AM

## Admin Dashboard Features
- Arabic RTL UI with dark navy + Netflix red theme
- Dashboard: total subscribers, expiring today/this week/this month
- Subscribers table: searchable, sortable, with expiry highlighting
- Edit subscriber form (email, profileName, expiryDate)
- Delete with confirmation

## Environment Variables / Secrets
- `TELEGRAM_BOT_TOKEN` — Telegram bot token from @BotFather
- `ADMIN_USER_IDS` — Comma-separated Telegram user IDs of admins
- `DATABASE_URL` — PostgreSQL connection string (auto-managed by Replit)
- `SESSION_SECRET` — Session secret

## Tech Stack
- **Backend:** Node.js, Express 5, Telegraf 4, Drizzle ORM, node-cron, Pino
- **Frontend:** React 19, Vite, Tailwind CSS, TanStack Query, Wouter, Radix UI
- **Database:** PostgreSQL (Replit managed)
