# TradeSim server

The server is the brain of TradeSim. It holds every rule about money, orders, identity and compliance, and the browser only shows what the server decides. It is built with Express 5, TypeScript, Prisma 6 and PostgreSQL, with Socket.IO for live updates.

Back to the [project README](../README.md) · See the [client README](../client/README.md).

## How a request travels

A request from the browser first passes the safety checks (rate limit, login check, KYC check). It then reaches a route handler, which calls helper files in `lib/` and saves the result to PostgreSQL through Prisma. Anything that moves money runs inside a database transaction, so it either fully happens or not at all. A few background timers also run on their own: filling pending orders, settling expired options, and emailing contract notes.

## Top-level files

**`package.json`**
Lists the server's dependencies and the commands to run it (`dev`, `build`, `start`). It is the first file to look at when you want to know how the server starts or which libraries it uses.

**`tsconfig.json`**
Holds the TypeScript compiler settings. It keeps the code strict, so many mistakes are caught before the server runs, and it sends the compiled output to the `dist` folder for production.

**`.env` (not committed to Git)**
Holds the secrets and switches: database address, JWT secret, email and SMS credentials, and testing flags. It stays on your machine only, because it contains passwords.

**`EQUITY_L.csv`**
A copy of NSE's list of listed companies. The seed script reads it to fill the stock list, so the platform has symbols to search and trade.

## `prisma/` (the database)

**`schema.prisma`**
The blueprint of the whole database: users, wallet, orders, trades, holdings, positions, watchlists, alerts, journal, IPOs, KYC documents and more. Prisma builds its typed database client from this file, so a change here changes what the whole server can store. It is the most important file for understanding the project's data.

**`migrations/` folder**
Holds the history of the database in order, from the first `init` migration to the latest KYC documents change. Each folder is one change to the tables. They are applied in sequence on a new database, so everyone ends up with the same structure. Old migrations should never be edited.

**`seed.ts`**
Fills a fresh database with the list of stocks that users can search and trade. Without it, the search box returns nothing.

**`seed-users.ts`**
Creates ready-made accounts for testing: one admin, five traders with verified KYC and one trader waiting for KYC review. It is meant for development only, because the passwords are public.

## `src/index.ts` (the main file)

This is the largest file in the server and the place where everything is connected. It sets up the web server, security headers, CORS and the general rate limit, then defines most of the API: balance, holdings, positions, orders, watchlists, alerts, KYC account details, bank accounts, market data, deposits and withdrawals, journal, IPOs and contract notes. The two bigger groups, login and KYC documents, live in separate router files. At the bottom it adds the error handler, starts the Socket.IO server, starts the four background jobs and begins listening on the port. If this file fails, the whole platform is down.

## `src/routes/`

**`auth.ts`**
Handles everything about proving who you are: sign-up, login, email and mobile code checks, resending codes, and the forgot-password flow. It enforces the lockout (5 wrong passwords lock the account for 30 minutes), applies stricter rate limits on these routes and issues the login token that lasts 7 days. It protects the front door of the platform.

**`kycDocuments.ts`**
Handles the upload, viewing and deletion of PAN and address-proof files. It checks that a file really is a PDF or image from its first bytes, stores it in the database, and moves a rejected KYC back to pending when the user uploads again. It also lets admins open any user's files for review.

## `src/middleware/`

**`auth.ts`**
Runs before protected routes. It reads the login token, checks it is genuine and not expired, and attaches the user to the request. A second check, for admins, blocks ordinary users from admin routes.

**`kyc.ts`**
Blocks trading and IPO applications until an admin has verified the user's KYC. It gives different messages for "not submitted", "waiting for review" and "rejected", so the user knows what to do next.

**`rateLimit.ts`**
Limits how often someone can call the API. There are separate limits for general use, login, sign-up, orders, money movements and one-time codes. This slows down password guessing and spam. The counts are kept in memory, so it assumes one server process.

**`security.ts`**
Adds standard protective headers to every response. It is a small file that makes the browser treat the API more safely.

## `src/lib/` (the business logic)

### Orders and money

**`prisma.ts`**
Creates the single database connection used by the whole server. Every file imports it from here, so the server uses one shared connection pool.

**`trading.ts`**
Holds the rules for what counts as a valid order, such as quantity and price limits, allowed order and product types, and whole lots for options. It also decides whether the market is open and rounds money to paise. It turns errors into clean replies for the browser, so it is used by almost every trading route.

**`fillOrder.ts`**
The one routine that completes an order. It claims the order so nobody else can fill it, calculates charges, writes the trade, updates the wallet, records the ledger rows and updates the holding or position. Market orders, triggered orders and the watcher all use it, so every fill behaves the same way. It is the heart of the order system.

**`orderEngine.ts`**
The price watcher. Every 10 seconds it looks at pending limit, stop-loss and take-profit orders and fills those whose price level was reached. It is what makes waiting orders work while the user is away.

**`charges.ts`**
Calculates the trading costs an Indian broker would take: brokerage, STT, exchange fee, SEBI fee, GST and stamp duty. Intraday and delivery trades are charged differently. It is why a trade's profit here is realistic.

**`ledger.ts`**
Writes one line in the wallet history whenever money moves, with the balance after that movement. It gives every deposit, withdrawal, trade and refund a traceable record.

### Market data

**`quotes.ts`**
Fetches the current price of a stock from Yahoo Finance. Prices are cached for a few seconds and simultaneous requests share one call, so many users do not overload the free source. Option contracts are priced from the option chain instead.

**`cache.ts`**
A small cache used by several files. It remembers results for a set time, lets simultaneous callers share one load, and returns the last known value if the source fails.

**`candles.ts`**
Fetches candle data for charts and offers the timeframes 1 minute to 1 week. Timeframes that Yahoo does not offer, such as 3 minutes, are built by combining smaller candles.

**`indices.ts`**
Knows the six indices (Nifty 50, Sensex, Bank Nifty, Nifty IT, Nifty Pharma, Nifty Next 50), fetches their quotes and reads the lists of member stocks from NSE files. It powers the Indices page.

**`yahooFinance.ts`**
Polls one symbol every 60 seconds and pushes the price to all browsers over Socket.IO. It is a small demo of live updates.

**`finnhub.ts`**
Connects to Finnhub's real-time WebSocket, currently subscribed to a demo crypto symbol, and forwards ticks to browsers. It also checks active price alerts when ticks arrive. It does not supply Indian stock prices.

**`nseIndia.ts`**
Code for polling NSE directly with browser-like headers. It is not started by `index.ts` right now, so it is unused, and it can be removed or switched on later.

### Options

**`optionChain.ts`**
The largest helper file. It builds an option chain for an index and expiry, prices contracts with the Black-Scholes formula, reads and creates option contract symbols, and creates an instrument for a contract the first time someone trades it. It powers the Options page and option orders.

**`expirySettlement.ts`**
Settles option positions after they expire, using the index closing price to work out their final value. It runs on a timer and can also be triggered by an admin route. Without it, expired options would stay open forever.

### Identity and checks

**`otp.ts`**
Creates and checks the six-digit one-time codes. Codes are stored only in scrambled form, expire after 10 minutes, allow 5 attempts and can be resent only every 60 seconds. It protects sign-up and password reset.

**`mailer.ts`**
Sends email through Gmail SMTP: verification codes and contract notes. If the email settings are missing, it prints the email in the server console, so development still works.

**`sms.ts`**
Sends text messages through Twilio for mobile verification. If the Twilio settings are missing, it prints the message in the console.

**`kycDocuments.ts`**
Defines which KYC documents are required, the allowed file size, and how to detect a file's real type. It also works out which required documents a user has not uploaded yet.

**`validate.ts`**
Checks the data from every form: sign-up, login, amounts, KYC details, bank details, alerts and codes. Bad data is rejected with a clear message before it can reach the database. It is a key part of the server's safety.

### Reports

**`contractNote.ts`**
Draws the PDF contract note for a trading day, showing the trades and their charges with a note number.

**`contractNoteService.ts`**
Collects a user's trades for a day in Indian time, creates the PDF and emails it. A daily timer sends notes after 16:00 to users who traded, and a record in the database makes sure nobody gets the same day's note twice.

## Background jobs

| Job | What it does |
| --- | --- |
| Order watcher | Every 10 seconds, fills pending orders whose price was reached |
| Expiry settlement | Settles expired option positions |
| Contract-note mailer | Emails daily contract notes after 16:00 IST |
| Price feeds | Pushes live price events to browsers over Socket.IO |

## Where each feature lives

| Feature | Files |
| --- | --- |
| Placing and filling orders | `index.ts`, `trading.ts`, `fillOrder.ts`, `orderEngine.ts`, `charges.ts`, `ledger.ts` |
| Sign-up and login | `routes/auth.ts`, `otp.ts`, `mailer.ts`, `sms.ts`, `validate.ts`, `rateLimit.ts` |
| KYC | `index.ts`, `routes/kycDocuments.ts`, `middleware/kyc.ts`, `lib/kycDocuments.ts` |
| IPO | `index.ts` and the `IpoApplication` table |
| Charts and indices | `candles.ts`, `indices.ts`, `quotes.ts`, `cache.ts` |
| Options | `optionChain.ts`, `expirySettlement.ts`, `trading.ts` |
| Contract notes | `contractNote.ts`, `contractNoteService.ts` |

## Run it

```sh
npm install
npx prisma migrate deploy && npx prisma generate
npx ts-node --transpile-only prisma/seed.ts
npx ts-node --transpile-only prisma/seed-users.ts   # development only
npm run dev        # http://localhost:5000
```

Environment variables are listed in the [project README](../README.md#configuration).