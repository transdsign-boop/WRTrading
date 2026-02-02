# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

WRTrading is a full-stack cryptocurrency trading automation platform that executes liquidation-triggered trading strategies on Aster DEX with optional Bybit mirror trading. It features real-time position monitoring, multi-credential support (multiple trading accounts), and a React-based dashboard.

## Development Commands

```bash
npm run dev          # Start development server (Express + Vite HMR)
npm run build        # Build for production (Vite frontend + esbuild backend)
npm run start        # Run production build
npm run check        # TypeScript type checking
npm run db:push      # Push Drizzle schema changes to PostgreSQL
```

## Architecture

### Directory Structure

- `client/` - React SPA (Vite, TanStack Query, Radix UI, Tailwind CSS)
- `server/` - Express backend with trading engine
- `shared/` - Shared Zod schemas and Drizzle ORM definitions
- `dist/` - Production build output

### Path Aliases

- `@/*` → `client/src/*`
- `@shared/*` → `shared/*`

### Key Server Files

- `server/routes.ts` - All REST API endpoints (~50+ endpoints)
- `server/aster-client.ts` - Aster DEX API client (REST + WebSocket)
- `server/bybit-client.ts` - Bybit API client
- `server/trading/trading-engine.ts` - Core trading logic per credential
- `server/trading/trading-engine-manager.ts` - Multi-credential engine orchestration
- `server/trading/position-monitor.ts` - Real-time position tracking and TP/SL
- `server/trading/bybit-mirror-service.ts` - Replicates Aster positions to Bybit
- `shared/schema.ts` - Database schema (Drizzle ORM) and Zod validation schemas

### Data Flow

1. Liquidation events stream via WebSocket from Aster DEX
2. Signal Generator analyzes momentum/market conditions
3. Order Executor places trades on exchange
4. Position Monitor tracks positions in real-time
5. TP/SL Manager handles automatic take-profit/stop-loss
6. Bybit Mirror Service (optional) replicates trades to Bybit
7. WebSocket broadcasts updates to connected dashboard clients

### Multi-Credential Isolation

Each trading account (credential) gets its own isolated Trading Engine instance. The database enforces `credentialId NOT NULL` with foreign key constraints on positions and trades tables to prevent cross-credential data leakage.

## Database

- PostgreSQL with Drizzle ORM
- Schema defined in `shared/schema.ts`
- Run `npm run db:push` after schema changes

## Frontend Architecture

- React 18 with wouter for routing
- TanStack React Query for data fetching/caching
- Radix UI components with Tailwind CSS styling
- WebSocket connection at `/ws` for real-time updates

## Design Guidelines

Mobile-first, touch-optimized interface following fintech design principles:
- Typography: Inter (primary), JetBrains Mono (numerical data)
- Monospace for prices and P&L values
- h-12 standard input/button height
- Card-based component organization with p-6 padding
- See `design_guidelines.md` for complete specifications

## Server Health & Reliability

- Health endpoint: `GET /api/health`
- WebSocket auto-reconnection with exponential backoff
- Health monitoring checks WebSocket (30s) and trading engines (60s)
- Keepalive script (`./keepalive.sh`) for process recovery
- See `README_KEEPALIVE.md` for details

## Environment

- Runs on port 5000
- Node.js 20, PostgreSQL 16
- Configured for Replit deployment (see `.replit`)
