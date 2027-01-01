# TwoTable

*Written by people. Read by people.*

One shared wall where prompts are answered by **people, not AI**. Newest first, with no
algorithmic feed, no likes and no generated text. Anyone can read. Writing is **invite-only**,
with **passkey** sign-in. Post under your name or anonymously.

## What it does

- **One shared wall.** Each prompt shows its author, time, how it was made ("written in 3 min",
  "spoken in 12 sec"), its answers (oldest first) and an answer box.
- **Today’s prompt.** At midnight in `DROP_TIME_ZONE`, TwoTable posts one question from the
  30-question table deck. The deck cycles in order. Each day gets a new thread and permalink.
  Startup fills only the current date. A removed thread stays removed. No extra job or AI key is required.
- **Invite-only membership.** You join by typing an invite code on the home page (or opening
  its link, `/join/CODE`), choosing a name and creating a passkey. There are no passwords and no
  email. Each member gets 5 codes, made and shown on My posts as soon as they open it.
  The database records who invited whom, so one bad account can be removed together with
  everyone it brought in. Reading needs no account and stores nothing about readers.
- **Passkey sign-in.** Uses WebAuthn (SimpleWebAuthn) with discoverable credentials: tap Sign in,
  confirm with your face, fingerprint or screen lock. Sessions last 180 days in an httpOnly
  `tt_session` cookie, and only a hash of the token is stored. Anyone who posted before
  invites existed (with the old `wall_uid` cookie) keeps their posts when they join from that
  browser.
- **Adults only.** Joining needs an 18+ tick and agreement to `/terms` and `/privacy`. Members who
  joined earlier are asked before they can post, take a table or invite anyone. My posts has
  **Download my data** and **Delete my account**. See `specs/008-compliance.md`.
- **Anonymity.** Anonymous posts keep the real user id in the database, for moderation. The API never sends that id or the display name to other people.
- **Human-made, by friction rather than detection.** Paste and drag-and-drop are blocked in
  text boxes. The client counts typed characters (from `input` events) and dictated characters.
  The server rejects a post unless typed plus credited spoken characters reach 50% of its length.
  Spoken credit is capped at 25 characters per second of recording. Posts are 2–280 characters
  for prompts and 2–2000 for answers.
- **Dictation (Speak).** Speech-to-text runs entirely on-device and the words appear in the box
  as you talk. It uses the English [TinyASR](https://github.com/dkaraush/tinyasr) model (a
  one-time ~35 MB download from Hugging Face) on a self-hosted WebAssembly engine, with multiple
  threads where cross-origin isolated (single-threaded on iOS). If a device can't keep up with
  live text, the whole recording is transcribed after you stop instead. Audio and
  text never leave the device, and the transcript is not rewritten by AI. Recordings stop after
  2 minutes. Set `localStorage['tt-voice-debug'] = '1'` or append `?voicedebug` to show a
  diagnostics line under the button.
- **Listen.** Reads a prompt and its answers aloud using the browser's own voices.
- **Country suggestion.** Table for two pre-fills the country picker from the visitor's IP
  address, looked up on our own server against a bundled dataset. The IP is not sent anywhere,
  stored or logged, and the member confirms or changes the country before it is saved. Private
  addresses and VPNs may give no guess or the wrong one.
- **Reports.** An item reported by 3 different people is hidden from everyone except its author.
- **My posts** (`#/me`) lists your own prompts and answers, including anonymous ones.

## Stack

- Vite + React 19 + Tailwind v4 on the front end.
- Express (`server.ts`). Production runs it with plain `node`, since Node 26 runs TypeScript
  directly; dev uses Vite middleware.
- Node's built-in `node:sqlite` stores everything in one database file. There is no database
  dependency.
- **Node 26+ required.**

## Develop

```bash
npm install
npm run dev        # http://localhost:3000, with hot reload
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Dev server with Vite middleware |
| `npm run build` | Build the client into `dist/` |
| `npm start` | Production server (always production mode; needs `dist/`) |
| `npm run lint` | Type-check |
| `npm test` | Server, component and utility tests |
| `npm run moderate -- …` | Moderation tool (see below) |
| `npm run backup` | Create a consistent SQLite backup (`VACUUM INTO`) |

## Configuration

Set these as environment variables (see `.env.example`):

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3000` | Most hosts set this for you |
| `DATABASE_PATH` | `data/wall.db` | **Must be on a persistent volume in production** |
| `SQLITE_BUSY_TIMEOUT_MS` | `5000` | How long SQLite waits (in ms) for write locks during concurrent traffic, moderation, or backups |
| `TRUST_PROXY` | `1` | Proxy hops to trust for client IPs. Use `0` if there is no proxy in front |
| `APP_ORIGIN` | request origin | **Set in production**, e.g. `https://curiousdates.com`. Passkeys are bound to this domain |
| `OPERATOR_NAME` | none | Who runs the site, shown on `/privacy` and `/terms` |
| `PRIVACY_CONTACT_EMAIL` | none | **Set in production.** Public address for privacy requests and complaints, shown on the same pages |
| `WAITLIST_ENCRYPTION_KEY` | none | **Set in production.** Encrypts waitlist emails; existing ones are encrypted at the next start. Back it up: addresses can't be read without it, so never change it |
| `INITIAL_INVITES` | `0` | For hosts without a shell. Until anyone has joined, the server keeps this many root invites (0–100) and prints their links on startup |

### Waitlist drip
Automated invites stay off until `WAITLIST_DRIP_ENABLED=true` and an email provider are set.
When enabled, the server checks hourly and invites pending, unsuppressed signups who have waited at
least `WAITLIST_MIN_WAIT_HOURS` (default 12, 0–168), oldest first, capped at `WAITLIST_DAILY_CAP`
(default 25, 0–500) per 24 hours. `WAITLIST_DRIP_INTERVAL_MINUTES` (default 60),
`WAITLIST_DRIP_BATCH_SIZE` (default 5), and `WAITLIST_INVITE_EXPIRY_DAYS` (default 14) tune runs.

## Deploy

### Where it runs now

The live site, **https://curiousdates.com**, runs on **Railway** (Hobby plan) in Singapore
(`asia-southeast1`), as one service called `twotable`:

| Setting | Value |
| --- | --- |
| Source | GitHub `Quarkykoala/teo-table`, branch `main`. Every push to `main` redeploys |
| Build / start | `npm run build` / `npm start` (Railpack installs dependencies first) |
| Health check | `/api/health` |
| Replicas | 1 (see step 4 below) |
| Volume | Mounted at `/data`, holding the database |
| Variables | `APP_ORIGIN=https://curiousdates.com`, `DATABASE_PATH=/data/wall.db`, `TRUST_PROXY=1`, `INITIAL_INVITES=5`, `RAILPACK_NODE_VERSION=26` |
| Temporary address | `twotable-production.up.railway.app` (don't make passkeys here) |

DNS is at Namecheap:

| Type | Host | Value |
| --- | --- | --- |
| ALIAS | `@` | the CNAME target Railway shows for `curiousdates.com` |
| CNAME | `www` | the CNAME target Railway shows for `www.curiousdates.com` |
| TXT | `_railway-verify` | the `railway-verify=…` token Railway shows. Must match exactly, or no HTTPS certificate is issued |

Attach both `curiousdates.com` and `www.curiousdates.com` as custom domains on the Railway service
so Railway provisions managed TLS for both hostnames (avoiding port 443 timeouts under apex HSTS
`includeSubDomains`). With `APP_ORIGIN=https://curiousdates.com`, the server automatically returns
a `301` redirect (or `308` for non-GET/HEAD requests) from `www.curiousdates.com` to
`https://curiousdates.com` with path, query string, and HSTS headers preserved.

Costs are usage-based: about $5 a month (the Hobby fee, which includes $5 of usage) until
traffic grows. Set a usage limit in Railway's billing settings. When the store or people-matching
needs a real database, add Postgres to the same Railway project.

### Any host

Any host that runs a long-lived Node 26 process with a persistent disk will work, such as
Railway, Fly or a VPS.

1. Build command: `npm ci && npm run build`. Start command: `npm start`.
2. Attach a persistent volume (for example at `/data`) and set `DATABASE_PATH=/data/wall.db`.
   Without a volume, every deploy wipes the wall.
3. Serve it over **HTTPS**. Browsers only allow the microphone on HTTPS, and the cookie is
   `Secure` in production.
4. Run a **single instance**. SQLite and the in-memory rate limits assume one process.
5. Set `APP_ORIGIN` to the public address. **Passkeys belong to one domain**: if you point a
   second domain at the app (www, say), redirect it to the main one. Don't serve the
   app on both, or passkeys made on one won't work on the other.
6. Health check: `GET /api/health` checks SQLite connectivity and returns HTTP 200 `{"ok":true}`
   when healthy, or HTTP 503 `{"ok":false}` when the database is unavailable.
7. **Let the first people in.** On the server, run `npm run moderate -- invite 5` and send those
   links out. Everyone after that is invited by members. On a host with no shell, set
   `INITIAL_INVITES=5` instead and copy the links from the startup log. Restarts show the same
   unused links, and the server stops printing them once the first person has joined.

In production the server sends a Content Security Policy, HSTS, `nosniff`, `X-Frame-Options`
and `Permissions-Policy` (microphone for this site only). It gzips responses and caches hashed
assets for a year. Writes are rate limited per person (10/min) and per network (40/min).
Reports are limited per network (15/hour), so nobody can hide posts by clearing cookies.

## Moderation

Run the tool on the server, against the same `DATABASE_PATH`. It is safe to run while the app
is up.

```bash
npm run moderate -- reported            # reported items, most reported first
npm run moderate -- recent 50           # newest prompts and answers
npm run moderate -- remove prompt 12    # delete a prompt with its answers
npm run moderate -- remove answer 34    # delete one answer
npm run moderate -- restore prompt 12   # clear reports so it shows again
npm run moderate -- invite 5            # invite links for new members (no inviter, no quota)
npm run moderate -- who prompt 12       # who wrote it (even anonymous) and who invited them
npm run moderate -- user <userId>       # a member, their inviter, and everyone they invited
npm run moderate -- ban <userId>        # sign them out, block their passkey, kill unused invites
npm run moderate -- ban <userId> --branch   # …and everyone they invited, all the way down
npm run moderate -- unban <userId>
```

A ban leaves the person's posts up; remove those with `remove`.

### Checking reports

Reports don't alert anyone, so someone has to look. Decide who, and do it at least once a day:

1. `npm run moderate -- reported`, `table-reports` and `room-reports`.
2. Remove what breaks the rules on `/terms`, and `ban` the person if needed. `restore` a post that was
   reported unfairly.
3. Someone appears to be under 18: `ban` them, then `erase` their account.
4. Threats to life or sexual content involving a child: don't delete it. Contact the authorities first.
5. Reported table answers and room messages are deleted 180 days after the last report.

### Data requests

Members export and delete their own data on My posts. For someone who can't sign in, first make sure
the account is theirs, then:

```bash
npm run moderate -- export <userId>        # their data as JSON
npm run moderate -- erase <userId> --yes   # permanent
```

## Back up

The whole wall is one SQLite file. To take a consistent copy while the app runs (using the shared
SQLite busy timeout and `VACUUM INTO`):

```bash
npm run backup                      # writes a timestamped backup next to DATABASE_PATH
npm run backup -- /data/backup.db   # or write to a specific path
```

Backups keep data that members have since deleted, so delete backup files older than about 30 days.

## API

JSON under `/api`:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Database readiness check (`200 { ok: true }` or `503 { ok: false }`) |
| GET | `/api/me` | `{ signedIn, displayName, invitesLeft }` |
| POST | `/api/me` | Set your display name `{ displayName }` (members) |
| POST | `/api/me/agreement` | `{ adult: true, acceptTerms: true }`: confirm 18+ and accept the current terms |
| GET | `/api/me/export` | Your data as JSON (needs a passkey check in the last 15 minutes) |
| DELETE | `/api/me` | Delete your account (same passkey check) |
| GET | `/api/legal` | Who runs the site: `{ name, contactEmail }` |
| GET | `/api/invites/:code` | Is this invite usable, and who sent it: `{ valid, inviterName }` |
| GET / POST | `/api/invites` | Your invites and who joined / make a new one (members) |
| POST | `/api/auth/register/options`, `/verify` | Join: `{ inviteCode, displayName, adult: true, acceptTerms: true }`, then the passkey response |
| POST | `/api/auth/signin/options`, `/verify` | Sign in with a passkey |
| POST | `/api/auth/signout` | End this browser's session |
| GET | `/api/wall` | Prompts with nested answers, newest first (`?before=<id>&limit=20`) |
| POST | `/api/prompts` | (members) `{ text, anonymous, composeMs, keystrokes, spokenMs?, spokenChars? }` |
| POST | `/api/prompts/:id/answers` | Same body as a prompt |
| POST | `/api/reports` | `{ itemType: 'prompt' \| 'answer', itemId }` |
| GET | `/api/me/posts` | Your own prompts and answers |

## Data credits

IP-to-country data for the country suggestion comes from
[ip-location-db](https://github.com/sapics/ip-location-db) (`geo-whois-asn-country`, CC0),
which includes statistics from the [Number Resource Organization (nro.net)](https://www.nro.net/)
licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
