# TradeSim client

The client is the part users see and click. It is built with React 19, TypeScript and Vite, with plain CSS. It shows data and sends requests. The server makes the real decisions.

Back to the [project README](../README.md) · See the [server README](../server/README.md).

## How the app is organised

`main.tsx` starts the app and wraps it with two shared providers: one remembers who is logged in, and one remembers the wallet balance. Public pages (login, sign-up, verify, forgot password) sit outside the guard. Every other page sits behind a guard that sends logged-out users to the login page, inside a frame with a top bar and a side menu. Admin pages have one more guard. Every page gets its data through one helper, `apiFetch`.

## Entry and shared files

**`main.tsx`**
Starts React, sets up the shared providers and lists every page address and which screen it shows. To add a new page, you add a line here.

**`api.ts`**
The only file that talks to the server. It adds the login token to each request, turns failures into readable errors and tells the app to log out if the token has expired. Every screen depends on it.

**`context/AuthContext.tsx`**
Keeps the login token in the browser and knows who the user is and whether they are an admin. It is used to show or hide admin links. The server checks the token again on every request, so this is only for the interface.

**`context/BalanceContext.tsx`**
Keeps one wallet balance for the whole app and refreshes it every 10 seconds and after each trade. It is why the top bar, dashboard and wallet always show the same number.

**`hooks.ts`**
Small reusable helpers that repeatedly fetch live prices for one or many stocks and remember which stock is selected.

**`format.ts`**
Helpers that show money in rupees, add plus and minus signs, choose green or red for gains and losses, format dates and work out whether the market is open, in pre-open or closed.

**`types.ts`**
Shared descriptions of the data shapes, such as a quote, an instrument and a charges breakdown, so the files agree with each other.

**`Icon.tsx`**
One collection of small icons used across the app, so the look stays consistent.

**`index.css`**
All of the app's styling: layout, cards, tables, forms, buttons, charts and the dark theme. There is no UI library, so any visual change happens here.

**`assets/`**
Image files, mainly the picture used on the login pages.

## Frame and guards

**`Layout.tsx`**
The frame around every logged-in page: top bar, side menu and the page area.

**`Navbar.tsx`**
The top bar. It shows the logo, whether the market is open, the wallet balance and a user menu with Profile & KYC and logout.

**`Sidebar.tsx`**
The side menu that moves between Dashboard, Terminal, Indices, Options, Portfolio, Wallet, Journal, Contract Notes, IPO and, for admins, the admin pages.

**`ProtectedRoute.tsx`**
Sends anyone without a login token to the login page. It protects every private screen.

**`AdminRoute.tsx`**
Sends ordinary users away from admin pages.

## Sign-in screens

**`Login.tsx`**
The login form. It handles wrong passwords, locked accounts and accounts that are not verified yet.

**`Signup.tsx`**
The registration form. After success it moves the user to verification.

**`Verify.tsx`**
Where the user types the codes sent to their email and mobile. It also offers resend with a short wait.

**`ForgotPassword.tsx`**
Asks for an email, then lets the user enter the code and a new password.

**`AuthHero.tsx`**
The decorative side panel shown next to the login and sign-up forms.

## Trading screens

**`Dashboard.tsx`**
The home page after login. It shows stock search, a chart, the order form, order and trade lists, the watchlist and alerts, so a user can see and act quickly.

**`Terminal.tsx`**
The full trading workspace. It uses the same pieces as the dashboard but arranged for trading, with the user's holdings and positions for the selected stock.

**`InstrumentSearch.tsx`**
The search box that finds a stock by name or symbol. It is used on the dashboard, terminal, watchlist and IPO pages.

**`OrderForm.tsx`**
The buy and sell form. The user picks the order type (market, limit, stop-loss, take-profit), the product (delivery, intraday, carry-forward), the quantity and prices, and sees an estimate of the charges before sending. It sends the order to the server and shows its replies, such as low balance or KYC not verified. It is the most important trading screen.

**`OrderBook.tsx`**
Lists the user's orders with their status and lets them cancel pending ones.

**`TradeBook.tsx`**
Lists completed trades with their charges, as the record of what was actually filled.

**`Watchlist.tsx`**
Lets the user create several lists of stocks and see their live prices.

**`Alerts.tsx`**
Lets the user set price alerts and listens for the server's live message when one is hit.

## Charts

**`StockChart.tsx`**
A small wrapper that decides which chart to show for a stock, and is used by the dashboard and the terminal.

**`CandleChart.tsx`**
The candlestick chart. It shows candles and volume, a legend that follows the cursor, timeframes from 1 minute to 1 week, pattern markers, Indian time and a fullscreen button.

**`patterns.ts`**
The rules that find candlestick patterns in the data: doji, hammer, shooting star, bullish and bearish engulfing, morning and evening star, three white soldiers and three black crows. They are for learning, not for trading advice.

**`PriceChart.tsx`**
The older live line chart that draws prices as they arrive.

**`useFullscreen.ts`** and **`FullscreenButton.tsx`**
A helper and a button that make a chart fill the screen and return from it.

## Market, indices and options

**`Indices.tsx`**
The market overview. It shows cards for the main indices, a candle chart of the selected index and its member stocks.

**`OptionChain.tsx`**
Shows the option chain for an index and expiry, with calls and puts around each strike. Clicking a contract opens the option ticket.

**`OptionTicket.tsx`**
The order ticket for one option contract. The user picks lots and sees the cost and charges before placing the order.

**`ExitDialog.tsx`**
A pop-up for closing a position. The user chooses a market or limit exit and how many lots to close, so partial exits are possible.

## Portfolio, wallet and records

**`Portfolio.tsx`**
Brings together the user's holdings and positions, shows profit and loss and opens the exit dialog.

**`Holdings.tsx`**
A table of delivery shares with quantity, average price, current value and gain or loss.

**`Positions.tsx`**
A table of open intraday and carry-forward positions with profit or loss.

**`WalletPage.tsx`**
Shows the balance, lets the user deposit or withdraw virtual money and lists the full history of every money movement.

**`Journal.tsx`**
A trading diary. The user writes notes about strategy, entry, exit and lessons, links them to trades, and can edit or delete them.

**`ContractNotes.tsx`**
Lists the days the user traded and lets them download a PDF contract note for each.

**`Ipo.tsx`**
The IPO screen. Users see open issues and apply or cancel. Admins create IPOs and run the allotment.

## Account, KYC and admin

**`ProfilePage.tsx`**
The Profile & KYC page. It puts the profile form and the bank accounts together.

**`Profile.tsx`**
Where the user fills in PAN and personal details and sees whether their KYC is pending, verified or rejected.

**`KycDocuments.tsx`**
Lets the user upload or replace their PAN and address-proof files and shows which are missing.

**`KycFiles.ts`**
A helper that opens a stored document in a new tab, sending the login token along.

**`BankAccounts.tsx`**
Lets the user save and remove bank accounts used for withdrawals.

**`Admin.tsx`**
The admin overview with platform statistics.

**`KycReview.tsx`**
The admin queue for KYC. An admin sees users by status, opens their documents and approves or rejects them. Users cannot trade until this is done.

## Habits to keep

- Load data with a short `.then()` inside `useEffect`, and use a `reloadKey` to refetch. The lint rule `react-hooks/set-state-in-effect` is on.
- Do not pass `undefined` to optional props (`exactOptionalPropertyTypes` is on).
- Send every request through `apiFetch`, never plain `fetch`.
- Do not add rules here that the server does not also enforce.
- To add a page: create the file, add a route in `main.tsx`, add a link in `Sidebar.tsx`.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check and build into dist/
npm run lint
```

Set `VITE_API_URL` in `client/.env` if the server is not at `http://localhost:5000`.