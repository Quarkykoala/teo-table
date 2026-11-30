# Spec 001 — The Wall (v1)

## Product

A place where prompts (questions) are answered by **people, not AI**. Everyone can read
everyone's prompts and answers. People may post anonymously. Later we will build profiles
from *how* people answer — v1 only needs to keep the data that makes that possible.

The **structure** follows the old Facebook Wall (circa 2007–2009): plain, text-first,
reverse-chronological, no algorithmic feed, no likes counter race, no images, no AI anywhere.

> **Superseded on look (2026-11-28):** the visual design is the original TwoTable design:
> paper/terracotta/sage palette, Fraunces + Plus Jakarta Sans, rounded editorial cards. Keep it.
> Do not restyle toward Facebook. Name: **TwoTable**. Tagline: "Written by people. Read by people."

## Scope of v1

1. **One shared wall.** Prompts listed newest first. Each prompt is a box showing: author
   (display name or "Anonymous"), timestamp, prompt text, answer count, and its answers
   underneath like comments (oldest first), with an "Write an answer…" box under each prompt.
2. **Post a prompt** — box at the top: "Ask the wall something…" with textarea + "Post" button
   + "Post anonymously" checkbox.
3. **Answer a prompt** — textarea + "Answer" button + "Answer anonymously" checkbox.
4. **Light identity, pseudonymous by default.** No passwords in v1. On first visit the server
   issues a random user id stored in an httpOnly cookie (`wall_uid`). The user sets a display
   name once (small "Choose a name" box; can be skipped, then shown as "Someone"). Anonymous
   posts store the real user_id in the DB (for future profiles and moderation) but the API
   **never** returns user_id or display name for anonymous items to other clients.
5. **Human-written friction (the "no AI slop" culture, not a detector):**
   - Paste is blocked in the answer and prompt textareas (onPaste preventDefault) with a
     small inline note: "Type it yourself — this wall is for human words."
   - Track compose time (ms from first keystroke to submit) and keystroke count; send with the
     post; store them. Show "written in 3 min" in small grey text next to the timestamp.
   - Server rejects posts where keystroke count < 50% of text length (pasted / injected text).
   - Min length 2 chars, max 280 chars for prompts, 2000 chars for answers.
6. **Seed prompts.** Seed the DB on first run with ~12 prompts taken from
   `src/data/seedCards.ts` (pick the general, non-dating ones), authored by "The Wall".
7. **Report button** on every prompt and answer ("Report") → stored in a `reports` table;
   an item with 3+ reports from distinct users is hidden from the wall.
8. **Your own page** at `#/me`: list of your own prompts and answers (including anonymous ones,
   marked "(posted anonymously)") — the seed of the future profile. No trait scoring yet.

Out of scope for v1: real auth, likes, follows, notifications, images, AI of any kind,
per-person walls, search.

## Technical

- Keep the stack: Vite + React 19 + Tailwind v4 + Express (`server.ts`, run by `tsx`).
- **Database:** Node's built-in `node:sqlite` (`DatabaseSync`, Node 26 is installed). File at
  `data/wall.db` (add `data/` to `.gitignore`). No new DB dependency.
- Tables: `users(id, display_name, created_at)`, `prompts(id, user_id, text, anonymous,
  compose_ms, keystrokes, created_at)`, `answers(id, prompt_id, user_id, text, anonymous,
  compose_ms, keystrokes, created_at)`, `reports(id, item_type, item_id, user_id, created_at,
  UNIQUE(item_type,item_id,user_id))`.
- API (JSON, under `/api`):
  - `GET /api/me` → `{ id, displayName }` (creates the user + cookie if missing)
  - `POST /api/me` `{ displayName }`
  - `GET /api/wall?before=<id>&limit=20` → prompts with nested answers, newest first
  - `POST /api/prompts` `{ text, anonymous, composeMs, keystrokes }`
  - `POST /api/prompts/:id/answers` `{ text, anonymous, composeMs, keystrokes }`
  - `POST /api/reports` `{ itemType: 'prompt'|'answer', itemId }`
  - `GET /api/me/posts` → own prompts + answers
- Put server logic in `src/server/` modules (e.g. `db.ts`, `wall.ts`, `validation.ts`) so it is
  testable; keep `server.ts` thin. Keep the existing rate-limiter idea for POST routes
  (e.g. 10 posts/min per user).
- Cookie parsing: do it by hand (tiny helper) or add `cookie-parser`; set
  `httpOnly, sameSite=lax`.
- **Remove all AI:** delete `src/server/gemini.ts`, `src/server/gemini.test.ts`, the Gemini
  routes in `server.ts`, the `@google/genai` dependency, and `GEMINI_API_KEY` from
  `.env.example`.
- **Remove the dating app UI:** delete the dating-specific components (Blueprint, Deck
  selector, Exercise555, TableMode, SessionWrap, Reflections, ConnectionDetailModal,
  SettingsModal, BottomNav, HomeView, TopBar), `src/utils/blueprint.ts(+test)`,
  `src/utils/storage.ts(+test)`, the cover images, and the dating types. Keep
  `src/data/seedCards.ts` only as a source for seed prompts (or move the chosen prompts into
  `src/server/seed.ts` and delete it).
- New UI components in `src/components/`: `Header`, `Composer`, `PromptCard`, `AnswerList`,
  `AnswerComposer`, `NamePrompt`, `MePage`. Hash routing (`#/` and `#/me`), no router lib.
- Update `package.json`: name `the-wall`, `test` script runs the new tests,
  `lint` = `tsc --noEmit` must pass.
- Tests (`node:test` via `tsx --test`): validation rules (length, keystroke ratio),
  anonymity (API output for anonymous items never contains user id / name), report hiding
  threshold, wall pagination order. Use an in-memory SQLite DB in tests.
- Update `README.md` with what the app is and how to run it (`npm install`, `npm run dev`,
  open http://localhost:3000).

## Done means

- `npm run lint` passes, `npm test` passes, `npm run build` passes.
- `npm run dev` serves the wall at http://localhost:3000; you can set a name, post a prompt,
  answer it, post anonymously, report, and see your posts on `#/me`.
- No reference to Gemini / genai / AI generation remains in the code.
- Do not commit or push. Leave the changes in the working tree.
