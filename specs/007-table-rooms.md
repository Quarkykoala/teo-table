# Spec 007: Rooms after a table

After a table reveals, the two people may move to a private room and keep talking. Nobody is ever sent there. Each person chooses in a pop-up, the room opens only if both say yes, and either can leave at any moment. Builds on spec 006 (Table for two). No AI anywhere: same human-writing rules as the wall and the table.

## Principles
- **Opt-in only.** Never move anyone into a room automatically. A high score (80%+) only makes the offer appear; both people still choose.
- **Private choice.** Nobody learns that the other person said no. A "no" and "didn't answer in time" look the same.
- **Leave any time.** One tap leaves, from anywhere in the room, with no reason asked.
- **Same anonymity as the table.** The partner is still only a country flag. Never a name, id or handle.

## Invitation (pop-up)
- Shown once per table, as a modal dialog over the revealed table, only when:
  - the table is revealed (both submitted, not expired),
  - the final compatibility meter is at least 80% (`ROOM_MIN_COMPATIBILITY`; the meter moves in steps of 10). Below that, the reveal shows "A private room is offered when two answers reach 80% compatibility." and no room can be opened, even by calling the API,
  - neither person has reported the other at this table,
  - neither person is table-blocked (spec 006 report rule) or has blocked the other (see Leaving).
- Copy (draft): "Keep talking with 🇯🇵? You can open a private room together. They only find out if you both say yes. You can leave whenever you like."
- Buttons: **Join the room** (primary) and **Not now**. Closing the dialog (Esc or backdrop) counts as Not now. Focus starts on **Not now**, so pressing Enter never opts anyone in by accident.
- The decision window is 10 minutes from reveal (`ROOM_INVITE_TTL_MS`). After that, no room can open for this table.
- **Join the room** → "Waiting for 🇯🇵… If they join too, the room opens here." with a Cancel link that withdraws the yes while still waiting.
- If both say yes inside the window, the room opens for both on their next poll.
- If the window ends without both yeses, the waiting person sees "The room didn't open this time." with no reason, and **Another table**.
- **Not now** is final for that table. The dialog does not come back. The revealed table stays as it is today.
- Accessibility: real `role="dialog"` with `aria-modal`, focus moves to the dialog and returns on close, Esc closes, works with screen readers and at 200% zoom. Use existing After Hours tokens. No restyling of other screens.

## The room
- Lasts 24 hours from opening (`ROOM_TTL_MS`), or until someone leaves.
- Header: partner flag and country, the table's prompt as context, time left, and a **Leave room** button that is always visible.
- Messages: 1–1000 characters, the existing `HumanTextarea` (typing and Speak dictation allowed, paste blocked), checked server-side with the same typed+spoken ≥ 50% rule as answers. Add a `'message'` kind to `PostKind` in `src/server/validation.ts` (today only `'prompt' | 'answer'`, both with a 2-character minimum).
- Contact details blocked in messages: links/URLs, emails, phone numbers, and `@handle` patterns are refused with a calm note ("Sharing contact details isn't allowed in rooms yet."). Plain arithmetic/regex only.
- Rate limit: at most 1 message per 3 seconds and 60 per hour per person.
- Updates by polling `GET /api/rooms/current` every 3 s while the room is open and the tab is visible (same pattern as the table).
- One open room per person at a time. While a room is open, `/table` shows the room; to take another table, leave the room first.

## Leaving
- **Leave room** asks once: "Leave this room? The conversation ends for both of you." Buttons: **Leave** and **Stay**. A checkbox **Don't pair me with them again** (off by default).
- Leaving closes the room for both, immediately and permanently. No re-entry, no reopening.
- The other person sees, on their next poll: "🇯🇵 left the room. The conversation has ended." with **Another table**. No reason is given.
- **Don't pair me with them again** writes a pair block. Neither person will be seated with the other at a table again (spec 006 pairing must check it), and the blocked person is not told.
- When the 24 hours end, the room closes the same way with "This room has closed."

## Reporting
- **Report** in the room menu: reports the partner, leaves the room for the reporter (as above), and adds a pair block automatically.
- Writes to `reports` with `item_type = 'room_seat'` and the reported person's `table_seats.id` for that room's table as item (`reports.item_id` is an integer). The room's messages are kept for moderation (see Retention); `npm run moderate -- room-reports` lists reported rooms with their last 50 messages.
- A **Report** button is also on the closed-room note, so someone whose partner left can still report them.
- Room reports count toward the spec 006 rule: 3 distinct reporters across a user's table seats and rooms block that user from tables and rooms.

## Retention
- Messages are deleted 7 days after the room closes, unless the room was reported. Reported rooms keep their messages until a moderator deletes them (there is no resolve command yet).
- Expiry and purging run lazily whenever someone checks `GET /api/rooms/current`; there is no background job.
- Invitations and pair blocks keep no message content.

## Data (SQLite, added to `src/server/db.ts`)
```sql
CREATE TABLE IF NOT EXISTS room_invites (
  table_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('yes', 'no')),
  decided_at INTEGER NOT NULL,
  PRIMARY KEY (table_id, user_id),
  FOREIGN KEY (table_id) REFERENCES tables(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL UNIQUE,
  opened_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  closed_at INTEGER,
  closed_by TEXT,            -- user id, or NULL when it expired
  close_reason TEXT,         -- 'left' | 'reported' | 'expired'
  FOREIGN KEY (table_id) REFERENCES tables(id)
);

CREATE TABLE IF NOT EXISTS room_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  compose_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (room_id) REFERENCES rooms(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS pair_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_room_messages_room ON room_messages(room_id, id);
```
Room members are the two `table_seats` of `rooms.table_id`; no separate membership table.

## API (JSON, members only, writes guarded like the rest)
- `POST /api/tables/:id/room` `{ decision: 'yes' | 'no' }` → `{ invite: RoomInviteState }`. 409 if the window closed or a decision already exists (except withdrawing a `yes` while still waiting: `{ decision: 'no' }` is allowed then).
- `GET /api/rooms/current?after=<messageId>` → `{ status: 'none' | 'open' | 'closed', room?: RoomView }`. A closed room is returned for 30 minutes after closing so the client can show why it ended.
- `POST /api/rooms/:id/messages` `{ body, composeMs, keystrokes, spokenChars? }` → `{ message: RoomMessage }`. 400 on validation or contact details, 429 on rate limit, 409 if closed.
- `POST /api/rooms/:id/leave` `{ block?: boolean }` → `{ left: true }`.
- `POST /api/rooms/:id/report` → `{ reported: true }` (also leaves and blocks).
- `TableView` gains `roomInvite: RoomInviteState | null`.

```ts
type RoomInviteState =
  | { state: 'open'; expiresAt: number }          // no decision from me yet
  | { state: 'waiting'; expiresAt: number }       // I said yes, partner undecided
  | { state: 'declined' }                         // I said no (never says what the partner did)
  | { state: 'lapsed' }                           // window ended without two yeses
  | { state: 'opened'; roomId: string };

interface RoomView {
  id: string;
  prompt: string;
  partnerCountry: string;
  openedAt: number;
  expiresAt: number;
  closed: null | { reason: 'left' | 'partner_left' | 'expired' | 'reported' };
  messages: RoomMessage[];                        // newer than `after`
}

interface RoomMessage { id: number; mine: boolean; body: string; createdAt: number }
```

## Client
- `TablePage` revealed state: show the invitation dialog when `roomInvite.state === 'open'`; inline waiting/lapsed notes for the other states.
- Room screen at `/table/room` (or a state of `/table`): message list, composer, time left, Leave and Report always reachable.
- Leave confirmation dialog as above. After leaving or closing, show the end note and **Another table**.

## Tests (to write with the code)
- Room opens only after two yeses inside the window; never after one yes, a no, or a lapsed window.
- A person cannot see the partner's decision through any response.
- Leave closes for both; no messages accepted after; partner gets `partner_left`.
- Pair block stops future seating of the pair in both directions of lookup.
- Contact-detail filter: refuses URLs, emails, phone numbers, @handles; allows ordinary text with numbers ("I'm 29", "3 cats").
- Rate limit, 24 h expiry, 7-day message purge, reported-room retention.

## Open questions (still open after the first build)
1. **Dating or friendship?** Affects invite copy, whether contact sharing is ever allowed, and safety rules.
2. **Age gate.** One-to-one rooms with strangers need at least an 18+ declaration at sign-up or before the first room.
3. **Notifications.** Accounts have no email or phone. Without web push or optional email, people won't know their partner replied during the 24 hours.
4. **Pairing rule.** Keep "different countries" as a hard rule, or make it a preference (Anywhere / Another country / Near me)?
5. **Compatibility.** Whether a "common ground" score (values taps, see the planned prompt redesign) is shown in the invitation as a nudge. It never decides who gets a room.
