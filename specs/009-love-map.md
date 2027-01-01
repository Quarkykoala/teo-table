# Spec 009: The Identity Map and the nightly drop

People see “Identity Map”. It was called the Love Map until 2026-12-30, and the code, tables and API paths keep the old name.

A member answers three questions, typed or spoken, and gets a map made of their own words. Once a night, everyone who saved a seat is seated in pairs by the rarest things they share. If both ask a question, a 24-hour room (spec 007) opens. Pairing is a word list and arithmetic, in `src/lovemap/`. AI only helps a map learn, for members who turn that on.

## Principles
- **Their words, not our labels.** People only ever see verbatim quotes. The concept that matched ("late-night walks") never leaves the server for a partner.
- **Same anonymity as the table.** In a drop, the partner is a country flag. Never a name.
- **Private by default.** Nobody can browse maps. A partner sees up to three shared things and one thing only you said. A link shows your name and shared things, and exists only if you turn it on.
- **Never force a pair.** No overlap means no table.
- **Private choice.** Passing, reporting and not answering all look the same to the other person.

## The map
- Three questions, then up to two more if there are fewer than 8 things. At least 3 are needed, 12 at most.
- Every answer passes the wall's typed-or-spoken check (`validatePost`). The server extracts the quotes; the browser's preview is only a preview.
- Stored per thing: quote, the sentence around it (shown only to its owner), concept, category, theme. The full answers are not stored.
- Quotes with links, emails, phone numbers or handles are never made.
- The owner can remove things (down to 3), make it again (this replaces everything), or delete it.
- **Rarity at first save.** The owner immediately sees one of their least common details, in their own words. Tapping any mark shows its frequency too. Counts include the owner and use distinct maps of members who are neither banned nor deleted. Similar concepts count, regardless of wording. The first map has no comparison yet. Counts stay off overlap links and drop tables.

## A living map
- **It grows.** One question opens 20 hours after the last answer, so the same time tomorrow always works. Up to 4 new things per answer, 60 on a map. A member can ask for a different one.
- **Daily rotation.** The map has its own 30 questions. Once open, the suggested question changes at midnight in `DROP_TIME_ZONE` even if skipped. Unanswered questions come first. Once fewer than two remain, older questions rejoin the rotation. An answer in progress stays on its original question. The public Wall’s separate daily thread uses the same calendar.
- Growing never replaces anything. If an answer brings up something already there, its count goes up and its mark gets bigger. Nothing fades or is dropped by itself; a full map asks for room.
- **Everything is connected:** to up to two earlier things in the same family, else the last of the same kind, else what was said just before. The family itself is never named.
- **It moves.** Marks breathe, marks can be dragged and pull their neighbours, and a new thing drifts out from what it connects to. Tapping one lights up its neighbours and lists them.
- **Up to 12 things** every quote is on show, joined by one line that never crosses the words, with a single light travelling along it. What truly connects shows on tapping. **Past 12** it becomes quiet lights in a spiral, oldest in the middle, and wanders by itself from one thought to a connected one every few seconds, showing the words of that thought and up to three neighbours.
- Quotes are whole thoughts where possible: a statement of up to nine words is kept complete, a longer one is cut to 3 to 6 words that never end on a hanging word (“Freedom are not”), and a bare word only fills a nearly empty map.
- A pause button (“Hold still”) stops all motion. Reduced-motion settings start it that way. Nothing animates off screen.
- Only the owner sees it. Changes caused by other people were left for later.

## Growing from the wall
Decided 2026-12-31: a map is made of everything a member writes or says outside private chats. This uses the word list alone, for every member with a map; no AI and nothing leaves the server.

- **Goes on the map:** answers and questions posted on the wall under the member's name, at once, and everything they posted before they made the map. **Never:** rooms, table answers, drop questions, anonymous posts, or posts hidden by reports.
- `postNodes` takes whole sentences, or a whole clause of a long one, at most 3 per post. It never clips. Empty replies ("same here") add nothing. The map shortens long ones; tapping shows all of it.
- It does not use up the daily question. The same thing said again counts as coming up again. Two different things about a broad topic ("films") stay two things.
- Deleting the post takes its things off the map. Taking a thing off the map marks its post (`off_map`), so starting over does not bring it back.
- `addWallToSavedMaps` runs once at startup for maps made before this (`user_version` 2).

## Learning from what someone writes
“No AI” on TwoTable means people don't post AI-written words. The app may use AI, but it never writes in anyone's name.

- **Not offered to members.** Decided 2026-12-31: members' words are not shared with an outside AI, so production has neither `OPENROUTER_API_KEY` nor `MEMBER_LEARNING=on`; both are needed. The choice, its routes' effect and its privacy text all stay hidden, and `/privacy` says no AI reads members' words. The rest of this section is what happens if that changes.
- **Opt-in.** “Let AI read what I write” (spec 010) is off until the member says yes. Without it the word list does everything.
- **What it reads:** answers to map questions, the quotes on the map, and wall answers and questions posted under the member's name, for those who said yes. **Never** rooms, table answers, drop questions, anonymous posts, or other people's words, including the wall question being answered. (Matching two members who both said yes, and suggested questions, are spec 010.) Chats are off limits until decided otherwise.
- **What it does** (`src/server/mapReader.ts`, Gemini Decision 2 through OpenRouter's Decisions API, which can score and choose but not write): scores whole statements in the member's own words (see spec 010); scores how each new thing relates to what is there; chooses the next daily question among those never answered.
- **How the map responds:** the same thing said again makes the mark bigger and brighter; related things are joined by a real connection (`love_links`) in place of the guessed one; something new and clearly personal is added. A wall answer adds at most 2 things, and only with a higher score than a map answer needs.
- **When:** picking quotes from a map answer happens while the member waits (4 seconds at most, then the word list takes over). Connecting, choosing the next question and reading the wall happen afterwards, one job at a time, in memory. A lost job means the map stays as it was, except that a wall post then goes through the word rules.
- Deleting a wall answer takes what came from it off the map. Turning it off stops the reading, removes the connections it found, and keeps the map.
- Requests may only go to Google's own servers, and only with data collection refused. Keep prompt logging off in the OpenRouter account.

## Matching
- Matching by meaning is built but off (spec 010). This is what runs today.
- Weight of a thing = `1 / ln(1 + people who have it)`. Same concept counts fully; same theme counts 35%.
- Broad concepts ("music") start with a head start of 40 people, so they stay nearly worthless while the community is small. The count shown to people is always the real one.
- The drop pairs strongest overlap first. Pairs who have not met at a drop come before pairs who have.
- Never paired: blocked pairs, members blocked by reports, banned or deleted accounts, anyone who has not accepted the current terms, anyone already in an open room.

## The drop
- Daily at `DROP_TIME` in `DROP_TIME_ZONE` (default 21:00 Asia/Kolkata, as in the prototype; production uses 21:00 America/New_York). Shown in each viewer's own time. The schedule follows daylight saving.
- Saving a seat covers the next drop only, and needs a map, a country, the 18+ and terms ticks, and no room that will still be open.
- The server checks every 15 seconds. If it was down for more than 10 minutes past the drop, those seats are marked missed rather than run late.
- A drop table lasts 30 minutes. There are no notifications yet, so 5 minutes (the prototype) would lose most pairs.
- Each person asks one question (300 characters, no contact details) about the thing only the other said. When both have asked, the room opens and the two questions are its first messages.
- Asking is the opt-in: the screen says a room opens if both ask. It can be withdrawn until then.

## Overlap links
- `/overlap/<token>`: opt-in, random, can be turned off (the old link then stops working for good).
- A visitor answers the same questions, without an account. Nothing they say is stored. They see the shared quotes, one thing only the owner said, and a 0–100 score.

## Data
- `love_maps` (`asked`: questions answered, oldest first), `love_nodes` (`created_at`, `mentions`, `wall_answer_id`, `wall_prompt_id`), `love_links`, `drop_seats`; `tables.kind` (`two` or `drop`), `table_seats.overlap_json` (what that person was shown).
- A drop table is a `tables` row, so rooms, reports, blocks, the 30-day and 180-day retention, export and deletion work as they already did.
- Deleting an account removes the map, seat and link at once, and clears its quotes from partners' tables unless the table was reported.

## API
- `POST /api/love-map/grow` with one answer
- `POST /api/love-map/reading` `{ on }`
- `GET|POST|DELETE /api/love-map`, `DELETE /api/love-map/nodes/:id`, `POST /api/love-map/link` `{ on }`
- `GET|POST /api/overlap/:token`
- `GET /api/drop`, `POST|DELETE /api/drop/seat`, `POST /api/drop/tables/:id/question|pass|report`

## Left out of this version
- Talk cards and swapping contacts at the end of a room (both were in the prototype). Swapping contacts needs a safety decision, because rooms block contact details.
- Opening a room from an overlap link, reminders before the drop, and partner drops.
- The word list is English.
