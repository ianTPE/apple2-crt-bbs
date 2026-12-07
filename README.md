# Apple ][ CRT BBS

A lightweight 40-column, 1983-style WebSocket BBS running on **Cloudflare Workers + D1**, built as the dial-up companion for [Apple ][ CRT](https://iantpe.github.io/apple2-crt/).

- Pure 7-bit ASCII, with all BBS UI lines strictly within **40 columns** (`\r\n`) for the Apple II green screen; BASIC listings are emitted unbroken per line so copy/paste back into `]` works cleanly.
- Passwordless 1983-style handle login (`HANDLE>`, blank for `GUEST`; reserved staff handles such as `SYSOP` / `SYS0P` / `ADMIN` are blocked for regular callers).
- Bulletins (`B`), Message Board (`M` / `W`), shared BASIC Programs library (`F` / `U`), and hidden SysOp moderation (`S` -> `DM <id>` / `DP <id>`, disconnects after 3 failed password attempts).
- Per-IP rate limiting (15s cooldown, 5 posts/hour; IPs stored only as salted SHA-256 hashes) and `Origin` allow-listing.

## Local development & tests

```sh
npm test                 # run unit tests (including SQLite schema check)
npm install              # installs wrangler
npm run db:init:local    # initialize local D1 SQLite database
npm run dev              # start local Worker at http://127.0.0.1:8787
```

WebSocket endpoint: `ws://127.0.0.1:8787/ws`

### Terminal client

A tiny keystroke-by-keystroke client is included for testing from a terminal (Node.js 22+). Press `Ctrl+]` to quit.

```sh
npm run client                                  # production BBS
npm run client -- ws://127.0.0.1:8787/ws        # local dev server
```

## Deploy to Cloudflare Workers (Free Tier)

1. Log in to Cloudflare:
   ```sh
   npx wrangler login
   ```
2. Create the D1 database and copy the printed `database_id` into `wrangler.toml`:
   ```sh
   npx wrangler d1 create apple2-crt-bbs
   ```
3. Initialize the remote database tables & seed welcome message (run this **once**, on a new empty database):
   ```sh
   npm run db:init:remote
   ```
4. Set your secrets (stored encrypted on Cloudflare, never committed to git):
   - Use a random `SYSOP_PASSWORD` of **at most 24 characters** (the SysOp prompt accepts no more). It is case-sensitive; to type it on an original Apple ][ / ][+ keyboard, stick to uppercase letters, digits and symbols such as `- . , / ! # $ % ?` and a random `IP_SALT` (so hashed IPv4 addresses cannot be brute-forced offline; without `IP_SALT`, the Worker logs a warning and falls back to a per-isolate ephemeral salt, which means the same IP hashes differently across isolates and per-IP rate limiting will not work reliably—so always set `IP_SALT` in production):
   ```sh
   npx wrangler secret put SYSOP_PASSWORD
   npx wrangler secret put IP_SALT
   ```
5. Deploy:
   ```sh
   npm run deploy
   ```

### Optional: Telegram notifications for new messages and programs

When both secrets below are set, every new message posted with `W` (number, handle, subject, body) and every BASIC program uploaded with `U` (number, name, handle, description, source) is forwarded to your Telegram chat as plain text. If they are not set, the feature is off. A Telegram failure never affects posting.

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy its token.
2. Send your bot any message, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser and copy `message.chat.id`.
3. Store both as secrets (no redeploy needed):
   ```sh
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_CHAT_ID
   ```

### Auto-deploy from GitHub

This Worker is connected to this repository with Cloudflare **Workers Builds**: every push to `main` deploys automatically, so there is no need to run `npm run deploy` by hand. Database changes are **not** applied automatically. Do not re-run `schema.sql` against an existing database to change it: its `CREATE TABLE IF NOT EXISTS` statements skip existing tables (so new columns are never added), and its seed `INSERT`s add duplicate welcome rows. Instead, write a migration that describes only the change and apply it with `npx wrangler d1 migrations create apple2-crt-bbs <name>` / `npx wrangler d1 migrations apply apple2-crt-bbs --remote`.

After deployment, Cloudflare gives you a `wss://apple2-crt-bbs.<your-subdomain>.workers.dev/ws` URL to plug into the Apple ][ CRT simulated modem.
