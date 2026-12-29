# TradeSim

A paper-trading platform for Indian stocks, indices and index options. Real prices, real charges, virtual money.

This document serves as both a quick start guide to TradeSim and a detailed resource for building and configuring it.

## Table of contents

- [What is TradeSim?](#what-is-tradesim)
- [Why choose TradeSim?](#why-choose-tradesim)
- [What TradeSim is not](#what-tradesim-is-not)
- [Getting started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Quick start](#quick-start)
  - [Starter accounts](#starter-accounts)
  - [Using TradeSim with curl](#using-tradesim-with-curl)
  - [Using TradeSim with Prisma Studio](#using-tradesim-with-prisma-studio)
- [Features and capabilities](#features-and-capabilities)
- [Project layout](#project-layout)
- [Configuration](#configuration)
- [Build TradeSim for production](#build-tradesim-for-production)
  - [Ubuntu 22.04 / 24.04 and Debian 12](#ubuntu-2204--2404-and-debian-12)
  - [macOS](#macos)
  - [Build flags and general notes](#build-flags-and-general-notes)
  - [Fixing build and start-up problems](#fixing-build-and-start-up-problems)
  - [Quality checks](#quality-checks)
- [Contributing](#contributing)
- [Data sources and disclaimer](#data-sources-and-disclaimer)

## What is TradeSim?

TradeSim lets a learner trade Indian stocks and index options with virtual money at real market prices, and pay the same kinds of charges a real broker would take. Every rule runs on the server, so the browser cannot cheat the order engine.

### Key use cases

- **Practice trading**: place market, limit, stop-loss and take-profit orders in delivery (CNC), intraday (MIS) and carry-forward (NRML) products.
- **Learn costs**: every trade shows brokerage, STT, exchange fee, SEBI fee, GST and stamp duty, rounded to paise.
- **Read the market**: live quotes, six index cards, candlestick charts from 1 minute to 1 week, and automatic candlestick pattern markers.
- **Trade options**: browse an index option chain, buy and sell option contracts, and see expiry settlement.
- **Try an IPO**: apply within the price band, have the amount blocked, and get a lottery allotment after the issue closes.
- **Understand onboarding**: sign-up with email and mobile one-time codes, KYC details and document upload, and admin review.
- **Keep records**: a trading journal, a full wallet ledger, and a PDF contract note for every trading day, also emailed after market close.

## Why choose TradeSim?

- **Safe by design**: orders, deposits, withdrawals and IPO bids use atomic database writes, so two requests can never spend the same rupee.
- **Realistic costs**: charges follow typical NSE equity rates, so a strategy has to beat them to show a profit.
- **Server-side rules**: KYC gates, rate limits, lockouts and validation are enforced by the API, not by the interface.
- **Plain stack**: React, Express, Prisma and PostgreSQL, with plain CSS and no UI framework, so the code is easy to read.
- **Honest about limits**: fills use the quoted price, so there is no queue position or slippage. See [What TradeSim is not](#what-tradesim-is-not).

## What TradeSim is not

TradeSim is a learning tool, not a brokerage and not investment advice. No real money moves, KYC is checked by an admin and not against government systems, and prices come from free data sources and can be delayed.

## Getting started

### Prerequisites

- Node.js 20 or newer and npm
- PostgreSQL 14 or newer
- Git

### Quick start

1. Clone the project and install both halves.

   ```sh
   git clone https://github.com/Sarthak-Gade/trading-platform.git
   cd trading-platform
   (cd server && npm install)
   (cd client && npm install)
   ```

2. Create the database.

   ```sh
   createdb tradesim
   ```

3. Create `server/.env`. Only the first two lines are required to start; see [Configuration](#configuration) for the rest.

   ```sh
   DATABASE_URL="postgresql://USER:PASSWORD@localhost:5432/tradesim"
   JWT_SECRET="replace-with-a-long-random-string"
   CLIENT_ORIGIN="http://localhost:5173"
   IGNORE_MARKET_HOURS=true
   ```

4. Create the tables and load the stock list.

   ```sh
   cd server
   npx prisma migrate deploy
   npx prisma generate
   npx ts-node --transpile-only prisma/seed.ts
   ```

5. Add test accounts (see [Starter accounts](#starter-accounts)).

   ```sh
   npx ts-node --transpile-only prisma/seed-users.ts
   ```

6. Start the server. It listens on port 5000.

   ```sh
   npm run dev
   ```

7. In a second terminal, start the client and open http://localhost:5173.

   ```sh
   cd client
   npm run dev
   ```

If no email or SMS credentials are set, sign-up codes are printed in the server console during development.

### Starter accounts

`prisma/seed-users.ts` creates accounts you can log in with straight away. It is safe to run again and never creates duplicates. Never run it on a real deployment, because these passwords are public.

| Account | Password | Notes |
| --- | --- | --- |
| `admin@tradesim.test` | `Admin@12345` | Admin, ₹10,00,000 balance |
| `trader1@tradesim.test` to `trader5@tradesim.test` | `Trader@12345` | KYC verified, different balances |
| `kyc.pending@tradesim.test` | `Trader@12345` | KYC pending, for testing the review flow |

### Using TradeSim with curl

```sh
# Log in and keep the token
curl -s -X POST http://localhost:5000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"trader1@tradesim.test","password":"Trader@12345"}'

# Check the wallet
curl -s http://localhost:5000/api/me/balance -H "Authorization: Bearer $TOKEN"

# Estimate charges, then search for a stock id
curl -s "http://localhost:5000/api/instruments/search?q=RELIANCE" -H "Authorization: Bearer $TOKEN"

# Place a market buy
curl -s -X POST http://localhost:5000/api/orders \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"instrumentId":"<id from search>","type":"buy","orderType":"market","qty":1}'
```

Tokens last 7 days.

### Using TradeSim with Prisma Studio

Prisma Studio is a browser GUI for the database. It is handy for checking users, orders, trades and the wallet ledger.

```sh
cd server
npx prisma studio
```

## Features and capabilities

Listed alphabetically.

- **Account lockout**: 5 failed logins lock the account for 30 minutes.
- **Alerts**: price alerts above or below a level, pushed over Socket.IO.
- **Banks**: save and list bank accounts.
- **Candlestick charts**: volume, crosshair legend, full screen, 1m to 1W timeframes, times shown in IST.
- **Candlestick patterns**: doji, hammer, shooting star, bullish and bearish engulfing, morning and evening star, three white soldiers, three black crows.
- **Charges engine**: brokerage, STT, exchange fee, SEBI fee, GST and stamp duty.
- **Contract notes**: PDF per trading day, on-demand download and a daily email after 16:00 IST.
- **Dashboard and portfolio**: holdings, positions, orders, trades and the wallet.
- **Indices**: Nifty 50, Sensex, Bank Nifty, Nifty IT, Nifty Pharma and Nifty Next 50, with member stocks.
- **IPO simulation**: price band, lot size, retail limit of ₹2,00,000, blocked funds, lottery allotment and refunds.
- **KYC**: details, PAN and address-proof upload, admin review, and a gate on orders and IPO bids.
- **One-time codes**: email and mobile verification and password reset, stored only as a keyed hash.
- **Option chain**: read-only chain, option ticket, partial exit dialog and expiry settlement.
- **Orders**: market, limit, stop-loss and take-profit, with a price watcher that checks every 10 seconds.
- **Rate limiting and validation**: per-IP and per-user limits and strict input checks on every route.
- **Trading journal**: notes on strategy, entry, exit and learnings, linked to trades.
- **Watchlists**: several lists, with a stock search.

## Project layout

```
trading-platform/
├── client/                 React 19 + TypeScript + Vite
│   └── src/                Pages (Terminal, Indices, Ipo, OptionChain ...), charts, hooks
└── server/                 Express 5 + TypeScript + Prisma 6
    ├── prisma/             schema.prisma, migrations, seed scripts
    └── src/
        ├── index.ts        API routes and start-up
        ├── routes/         auth and KYC document routes
        ├── middleware/     auth, KYC gate, rate limit, security headers
        └── lib/            order engine, charges, quotes, candles, indices,
                            option chain, OTP, mail, SMS, contract notes
```

## Configuration

Server settings live in `server/.env`. The client reads one optional setting, `VITE_API_URL`, which defaults to `http://localhost:5000`.

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `JWT_SECRET` | Yes | Signs login tokens and keys the one-time-code hashes. Use a long random value |
| `PORT` | No | API port, default 5000 |
| `CLIENT_ORIGIN` | No | Allowed browser origins, comma separated. If unset every origin is allowed, so set it in production |
| `TRUST_PROXY` | No | Set to 1 behind a proxy or load balancer so rate limits see the real client address |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | No | Email for verification codes and contract notes. Without them, emails are printed to the console |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID` | No | SMS codes. Without them, SMS text is printed to the console |
| `FINNHUB_API_KEY` | No | Optional real-time price feed |
| `NSE_BASE_URL` | No | NSE host for option data, default `https://www.nseindia.in` |
| `CONTRACT_NOTE_EMAIL_TIME` | No | Time (IST) after which daily notes are emailed, default `16:00` |
| `CONTRACT_NOTE_EMAILS` | No | Set to `false` to turn off the daily email |
| `IGNORE_MARKET_HOURS` | No | Set to `true` to place orders outside market hours. For testing only, never on a real server |
| `NODE_ENV` | No | Set to `production` when deployed |

## Build TradeSim for production

### Ubuntu 22.04 / 24.04 and Debian 12

1. Install Node.js 20 or newer, PostgreSQL and Git.

   ```sh
   sudo apt update
   sudo apt install -y git postgresql
   # Install Node.js 20+ from NodeSource or with nvm
   ```

2. Download and build the server.

   ```sh
   git clone https://github.com/Sarthak-Gade/trading-platform.git
   cd trading-platform/server
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   npm run build
   ```

3. Run it.

   ```sh
   NODE_ENV=production node dist/index.js
   ```

4. Build the client and serve the `client/dist` folder from any static host. Point it at your API.

   ```sh
   cd ../client
   VITE_API_URL="https://your-api.example.com" npm run build
   ```

### macOS

Install Node.js and PostgreSQL with Homebrew, then follow steps 2 to 4 above.

```sh
brew install node postgresql@16 git
brew services start postgresql@16
```

### Build flags and general notes

- Use `npx prisma migrate deploy` in production. Use `npx prisma migrate dev` only on your own machine while changing the schema.
- Never set `IGNORE_MARKET_HOURS=true` on a real server.
- Never run `seed-users.ts` against a real database.
- Run one server process. The rate limiter keeps its counts in memory, so several processes behind a load balancer would each count separately.
- Set `TRUST_PROXY=1` behind a reverse proxy, and `CLIENT_ORIGIN` to your site's address.

### Fixing build and start-up problems

- **`@prisma/client` has no exported member or model**: run `npx prisma generate` again after any schema change.
- **Twilio says the number is unverified**: trial accounts can only text verified numbers. Verify the number in the Twilio console, or use the seeded accounts.
- **Quotes or charts are empty at night or at weekends**: the market is closed. Daily and weekly timeframes still work.
- **Yahoo or NSE returns errors**: both rate-limit free callers. Quotes are cached, and old values are marked stale instead of failing.
- **Port already in use**: change `PORT` in `server/.env`, and `VITE_API_URL` for the client.

### Quality checks

```sh
cd server && npx tsc --noEmit
cd client && npx tsc -b && npx eslint .
```

There is no automated test suite yet.

## Contributing

Open an issue to discuss a change before sending a pull request. Keep to the existing stack, run the quality checks above, and do not commit `.env` files or real credentials.

## Data sources and disclaimer

Prices and candles come from Yahoo Finance, index member lists and option data from NSE, and optional real-time prices from Finnhub. These belong to their owners and may be delayed or change without notice. TradeSim is for education only and is not investment advice.

License: TODO (add a LICENSE file and name it here).