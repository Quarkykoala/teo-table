# Spec 003 — Go-to-Market Strategy

TwoTable's plan to get its first real groups writing, with zero paid budget, one operator and a founding group. It builds on Spec 002 (Growth Playbook): the targets, definitions, experiments (a)-(g) and the `npm run moderate -- stats` command live there. This spec turns them into a calendar, messages, channels and a weekly routine.

Two features are assumed to ship during this plan:

- **Group codes.** `npm run moderate -- group <label> [maxUses] [hours]` creates one code with a use cap and an expiry. `npm run moderate -- ban-group <label>` kills the code and its branch. Defaults: 30 uses, 48 hours.
- **Faster waitlist.** A public waitlist that invites people after `WAITLIST_MIN_WAIT_HOURS` and at most `WAITLIST_DAILY_CAP` a day, so demand does not outrun the invite supply.

Everything below assumes reading is open to anyone, writing is invite-only, and the wall never uses AI text, likes or a ranked feed.

## 1. Positioning

**One-line statement:** TwoTable is one shared wall where prompts are answered by people, not AI. Anyone can read. Writing is invite-only, typed or spoken by a person, with no feed, no likes and no algorithm.

**The enemy:**

- **AI-generated sameness.** Feeds fill with fluent, generic text that nobody had to think to write. It is cheap to produce and hard to trust.
- **Algorithmic feeds.** Ranking rewards outrage and volume, makes every post a performance, and turns reading into a slot machine. TwoTable is reverse-chronological and has no like counter.

**Why now:** AI text is everywhere in 2025-2026: replies, comment sections, reviews, schoolwork and even personal messages (verify current figures before quoting any). When anyone can generate endless text for free, a few typed words that took a person three minutes become a visible signal. The cost of typing is the proof. Small groups feel that loss first and want a calm room again.

**Proof points from the product:**

- Paste and drag-and-drop are blocked in text boxes, with the inline note "Type it yourself — this wall is for human words."
- The client counts typed characters and credited dictated characters. The server rejects any post where typed plus credited spoken characters reach less than 50% of its length.
- Spoken credit is capped at 25 characters per second, and dictation runs on-device and is never rewritten by AI.
- Every post shows how it was made: "written in 3 min" or "spoken in 12 sec" next to the timestamp.
- No likes, no ranking, no algorithmic feed. Reports from 3 different people hide an item.
- Invite-only writing with passkey sign-in, anonymous posting allowed, and the real user id kept server-side for moderation.

**Three candidate taglines:**

1. **Written by people. Read by people.** (existing; calm, clear, easy to say)
2. **People, not prompts.** (shorter, names the enemy directly)
3. **A quiet wall for human answers.** (sets the mood; less punchy)

Use the first as the default. Test the second in Show HN and indie-web copy where the "AI vs people" contrast needs to land in the title.

## 2. Target groups (ranked)

Ranked by fit with how the product already works: small groups, people who value written answers, and a room size where 10+ writers is a visible share of the people present.

| Rank | Group | Why it fits | How to reach them | First prompt that hooks them | First launch group size |
| --- | --- | --- | --- | --- | --- |
| 1 | **Writing groups and journaling communities** | They already value writing as practice and dislike AI shortcuts. They meet regularly and answer prompts on purpose. | Personal outreach to group hosts; writing meetups; journaling forums and Discords; local writing circles. | "What did you write this week that you did not post anywhere?" | 15-30 members ("a third writing" needs about 10) |
| 2 | **Teachers and classrooms** | A class is a ready-made group with a shared context. Typing makes the answer the work, and anonymous mode lowers the cost of a shy student. | Teacher friends first, then teacher communities and colleagues in the same school or department. | "What is one thing school never taught you that you had to learn yourself?" | One class, 20-35 learners, or one teaching team's group |
| 3 | **Small Discord/Slack communities** | They already have a channel and a set of regulars. A single group code drops the whole room in at once, and the wall is calmer than chat for longer answers. | Ask their admins directly. Communities of 30-200 members with active daily chat. | "What is something everyone in this server should know?" | 30-100 members |
| 4 | **Families and friend circles** | The highest-trust, lowest-risk first network. They already share prompts at dinner. Privacy and anonymity limits are small inside a tight circle. | Personal networks: the operator's own family, close friends, and their friends. | "What is a small thing someone here did for you that you still remember?" | 10-20 people |
| 5 | **People tired of AI content** (HN, indie web) | They are the audience that feels the enemy most. Reach is wide but trust is earned carefully, and skepticism is high. | Hacker News Show HN, Indie Hackers, personal blogs, small subreddits. Use after density exists. | "What have you stopped using because AI made it worse?" | No launch group. A reader-to-writer trickle only after the wall has density |

Rules for picking the next group, from the playbook:

- One group at a time. Adjacent to a group that already works.
- 30-100 people is the playbook's launch sizing for experiment (b); the smaller ranks above start tighter on purpose.
- Do not open rank 5 to everyone until the wall passes density: at least 10 active writers in one group and 80% of launch prompts answered by hour 2.

## 3. Messaging

**One message per target group:** keep it short, lead with the reader's problem, end with one action.

| Group | Message |
| --- | --- |
| Writing/journaling | "You already write for the practice. TwoTable is a small wall where answers are typed by real people, no likes, no feed, no AI text. Type a response, show the time it took." |
| Teachers/classrooms | "A class prompt board where students must type or speak their answers themselves. No pasted AI text, no likes, no accounts with email or passwords, anonymous mode if a student wants it." |
| Discord/Slack | "A calmer page for the questions worth keeping. Your community gets one group code for the launch hour. Answers stay in order, no ranking, no bot text." |
| Families/friends | "A shared wall for the questions you actually ask each other. Everyone answers in their own words, no likes, no algorithm, and the wall stays just ours." |
| Tired of AI content | "One wall where every answer is typed, spoken or absent. Paste is blocked and the server checks the typing ratio. Reading is open; writing is by invite." |

**Invite DM template** (personal, one per person, never mass-sent):

> Hi [name] — I've been working on TwoTable, a small wall where prompts are answered by people, not AI. No feed, no likes, no generated text; you type or speak your answer and it shows how long it took. I'd like you to be one of the founding writers. Here is your invite link: [link]. It takes a minute: choose a name, make a passkey, then post one prompt and answer two. Would love your first question on there.

**Group-launch announcement template** (for the group's existing channel, posted by the operator or the group host):

> On [day] at [hour] [group name] gets its own TwoTable wall for 48 hours via one group code: [link]. One shared page where we answer each other's questions in our own words, in order, no likes, no ranking, no AI text. Paste is blocked on purpose. Anyone can read; to write you need the link. Come with one question and answer two prompts when the wall opens. If you'd rather not use your name, there is an anonymous option. A [minute] read before joining: [link to wall].

**Show HN post draft** (only after the wall has density; post as the operator, no hype):

Title: `Show HN: TwoTable — a shared wall where every answer is typed by a person`

> I built TwoTable because my feeds started to feel like they were written by the same machine. It is a plain shared wall: prompts newest first, answers oldest first, no algorithmic ranking, no like counts, no images. Anyone can read without an account. Writing is invite-only, and joining uses a passkey instead of a password.
>
> The product's one rule is that people write the text. Paste and drag-and-drop are blocked in the text boxes. A post is rejected unless the typed (or on-device dictated) characters reach 50% of its length, and the spoken credit is capped at 25 characters per second. Each post shows how it was made, like "written in 3 min". You can post under your name or anonymously; the real account stays server-side for moderation, and three distinct reports hide an item.
>
> It runs on Node, Express and one SQLite file. There is no AI in it, including for prompts and share text. Right now a small founding group is seeding the wall with real prompts and answers. I would like the HN crowd to try to break the concept: read it, report what feels off, and tell me where the friction is honest or just annoying. Link: [url]. A code for HN readers: [group code, capped and expired].

## 4. Channels

No paid ads. Every channel is free, and every action has a measure and a moment.

| Channel | Effort | Expected effect | How to measure | When |
| --- | --- | --- | --- | --- |
| **Show HN** | Medium — write honestly, answer comments for a day | Burst of skeptical readers; a few high-signal writers if the wall is full; feedback on friction | Visits and joins from the post day (`stats` join counts, code label used); comments about the human-check rule | Once, around week 8-9, when a group is passing its pass bar |
| **Indie Hackers** | Low — one honest build log post | Small, durable trickle of founders and indie-web readers; useful feedback on cold start | Referral visits, waitlist rows, activated invitees from a label | Weeks 6-8 and again after a milestone |
| **Relevant subreddits** (e.g. r/writing, r/Journaling, r/teachers, r/startups, r/IndieWeb — read each rule first) | Medium — answer questions first, post only where self-promo is allowed | Niche group hosts find it; occasional launch group | Referrals and joins per thread; removed-post count | Weeks 4-12, only in communities where the operator is already a participant and the rules allow it |
| **Writing and teacher communities** (meetups, forums, Discords) | High — personal relationships | The two strongest launch groups; hosts who bring their own room | Activated invitees per group label; answer rate at launch hour | Weeks 2-5, then again for each new group |
| **Personal networks** (friends, family, colleagues) | Low — personal notes | The founding 20 and the first family/friend group; safe feedback | Joins, week-1 prompts and answers per person | Week 1 and ongoing |
| **Prompt permalink sharing** | Low — one tap per share | Each shared prompt is a page with a preview that leads back; readers see the "invite-only" line | Answer shares, visits from share links, join code after a share visit | From week 3, continuously; more useful once experiment (d) ships |

Channel rules:

- Read the self-promo rules before posting. Ask a mod when unsure. One post per community, not a cross-post blast.
- Never buy upvotes, never post as anyone else, never use AI to write posts or comments.
- Label every code (e.g. `hn-launch`, `writing-group-1`) so `stats` and code use show which channel worked.

## 5. Launch sequence (12 weeks)

One group at a time. One experiment added at a time. Week starts on Monday so the weekly review line matches `npm run moderate -- stats 7`.

| Weeks | Phase and playbook experiments | Operator actions | Entry criteria | Exit criteria (from `stats` and the wall) |
| --- | --- | --- | --- | --- |
| **1-2** | **Founding 20 — experiment (a)**; start **prompt of the day (c)** and the **standby rota (g)** | Write the list of 20 connectors and mavens. Send 20 personal invites (`npm run moderate -- invite 20`). Open the founding chat. Prepare a 7-day prompt queue by hand. Ask each founder for one prompt and two answers. Name two on call each day. | Repo deployed at the public URL; backup works; `moderate -- stats` runs; initial invites printed | At least 15 of 20 joined; 10+ posted a prompt and an answer within 7 days; at least 5 invited someone who wrote. If not met, do not start group launches |
| **3-5** | **First group code launches — experiment (b)**, with (c) daily and (g) fast answers | Pick group 1 (writing/journaling or friends). Create one group code with `moderate -- group <label> 30 48`. Post the launch announcement in the group's channel. At the launch hour, founders are online; T-1 day founders post 8-10 prompts; T+2 hours answer everything still open. Measure 24 hours later. | Founders' pass bar met; group host agreed to launch hour; 8-10 prompts ready; on-call rota filled | 10+ distinct writers in 24 hours; 80%+ of launch prompts answered by hour 2; median time to first answer under 2 hours. If pass: pick group 2, adjacent to group 1. If fail: fix answers and density, launch no new group |
| **6-7** | Second group launch (b); **share cards (d)** and **status counters (e)** ship if not already live; **waitlist opened publicly** | Repeat the launch-hour runbook with group 2 (teacher/classroom, Discord or Slack). Turn on the public waitlist: anyone can join from the home page; invites go out after `WAITLIST_MIN_WAIT_HOURS`, up to `WAITLIST_DAILY_CAP` a day. Share prompt permalinks in the group channels | Group 1 passed its exit criteria; waitlist feature deployed; `WAITLIST_MIN_WAIT_HOURS` and `WAITLIST_DAILY_CAP` set to small honest values | Waitlist invitations sent each day without manual work; activation of waitlist invitees tracked; 20+ answer shares in 2 weeks (d); escape velocity still driven by members' codes |
| **8-9** | **Show HN** once the wall has density; experiment (f) bonus codes live | Run `stats 7` and pick the moment: at least 10 active writers in the current group and the last launch passed. Write the Show HN draft honestly. Make a capped, labelled group code for HN readers. Answer every comment for the post day. Watch `reported` hourly that day | Exit criteria of two group launches met; share cards render correctly in a card validator; someone else can run the moderation checklist from the spec | Wall still has 80%+ of prompts answered within 2 hours after the spike; no group-code abuse (no surge of low-typing posts); at least 5 new activated writers from HN within 4 weeks. If the post brings only angry traffic, stop channel experiments for 2 weeks |
| **10-12** | **Repeat group launches** (b) through members; (f) bonus codes for activated invitees; keep (c) and (g) running | Ask top inviters from `stats` who they know. Launch one new group every 1-2 weeks using a fresh group code. Turn on +2 codes per activated invitee (capped at 15 unused). Keep the waitlist flowing. Hold the weekly review each Monday | Current group passed its bar; on-call rota healthy; operator time under the weekly limit | Viral coefficient >= 1.0, unanswered share <= 10%, median time to first answer < 3 hours over a 7-day window; activation >= 50% over 28 days. Then consider opening signup per section 6 |

Backup before each phase change: run `npm run backup` before Show HN week and before any signup policy change.

## 6. Access policy

Writes stay invite-only until the playbook's opening conditions hold. Reading stays open to everyone, always.

| Access route | What it is | Use when | Defaults |
| --- | --- | --- | --- |
| **Single code** | One person, one invite; operator codes via `moderate -- invite N`, member codes (5 each, bonus per (f)) | Hand-picking the founding 20, replying to someone who asks for a code, one-off guests | No group label; operator codes have no inviter |
| **Group code** | One code for a whole room, capped uses and expiry; `moderate -- group <label> [maxUses] [hours]` | A timed launch for one group (experiment b), or a channel like Show HN with a bounded window | **30 uses, 48 hours.** Shorter (24 h) for Show HN; longer (72 h) only if the launch hour was missed. Label every code. Kill abuse with `moderate -- ban-group <label>` |
| **Waitlist** | Public signup for an invite; invites sent after `WAITLIST_MIN_WAIT_HOURS`, up to `WAITLIST_DAILY_CAP` a day | Weeks 6+ when interested people outnumber available codes, or after Show HN traffic | Set both env values small and honest. No fake queue, no bought places, no priority tiers |

Group code rules:

- One group, one code. Never post a group code in a public place without an expiry.
- If a group code is abused (spam, AI text attempts, harassment), run `ban-group <label>`; ban the offending branch with `ban <userId> --branch` if the account tree is rotten.
- Do not hand out new group codes to a group that failed its launch bar. Fix the room first.

When to consider opening signup (all three must hold, checked with `stats`, not vibes):

1. Viral coefficient >= 1.0 for several consecutive weeks (target: 4 weekly windows) with zero operator invites in the measured week.
2. Activation rate >= 50% over a 28-day window.
3. Reports are handled without the operator: the weekly review finds the queue already cleared by the 3-report auto-hide plus routine member behavior, with no backlog and no repeat homeless/abuse cases.

If all three hold, open signup in one small step (open registration for a limited window or the waitlist invite delay at zero), keep the group-code and report tools on, and keep `stats` weekly. If any number drops after opening, close registration again and say so.

## 7. Metrics and weekly review

The dashboard is `npm run moderate -- stats 7` (short window) and `stats 28` (context), plus `moderate -- reported` and `moderate -- recent 50`. Never report signups or page views as a win.

| Read each week | Target (7-day unless noted) | Decision it drives |
| --- | --- | --- |
| Viral coefficient (raw counts too) | >= 1.0 | If below: pick (f) bonus codes or (e) status counters; ask top inviters who they know. If >= 1.0 for several weeks: start signup conditions check |
| Unanswered share | <= 10% | If high: fill the rota (g), shorten launch prompts, check which group isn't answering; consider a prompt-of-day reset |
| Median minutes to first answer | < 3 hours | If slow: increase founders on call; pause new group launches until under 2 hours |
| Activation rate | >= 50% | If low: review the `/join/CODE` flow, name + passkey steps, and whether new members see a full wall. Do not give them more codes yet |
| Answers per prompt (older than 7 days) | >= 3 | If low: prompts are too hard or the room is too quiet. Change prompt style or bring the next group |
| Weekly active writers | grow week over week during a launch | If flat: stop adding groups; go back to the one working group |
| Reports per 100 posts / open reports | falling, queue empty | If rising: open the reported queue now, decide restore/remove/ban, pause the group's growth experiment |
| Top inviters | at least 10 members with 2+ activated invitees by week 4 (e) | If concentrated in one person: thank them; spread invites through the next group |

Weekly review, Monday, 20-30 minutes: follow the playbook's seven-step ritual. Add one line to the log under three headings: **what moved**, **what we try next**, **what we stopped**. Pick only one experiment to change.

## 8. Risks and mitigations

| Risk | Signal | Mitigation | Kill rule |
| --- | --- | --- | --- |
| **Empty-wall first impressions** | New visitor lands on a wall with no fresh answers; launch-hour unanswered share high; prompts sitting open over 2 hours | Never share a link before the founding group pre-fills 8-10 prompts; timed launches with founders online; prompt of the day; standby rota answers everything open after 2 hours by hand | If a launch shows an empty wall (fewer than 10 distinct writers in 24 h or 80% of prompts unanswered by hour 2), pause group launches and fix density before inviting anyone else |
| **Spam / AI text via group codes** | A code spreads to an unfriendly channel; surge of low typing ratio posts; new accounts posting links; reports rising right after a code leaks | Group codes are capped and expire (30 uses / 48 h default, shorter for public posts). Server keeps the 50% typed-or-spoken check and 25 chars/sec spoken cap. Label and monitor each code; `ban-group` and `ban --branch` in one action. Review newest posts during any launch | If a code produces spam or repeated AI attempts, kill that code immediately with `ban-group`, do not reissue it to the same channel |
| **Anonymity abuse** | Reports per 100 posts rising; sustained harassment in one thread or group; complaints to the operator | Real user id stays server-side; 3 distinct reports hide an item; check `reported` daily during launches; founders set the tone in the first prompts; fast `remove`/`ban --branch`. Never unmask an anonymous poster publicly | Sustained harassment (3+ reports on more than 5% of posts in a group, or a targeted-abuse report): pause that group's growth experiment. Growth slower than harm |
| **Show HN pile-on** | Angry or dismissive comments; "this is just X" threads; traffic spike without joins; flagging | Post once, honestly, from the operator's account; answer every comment for a day with facts, not defensiveness. Have the wall full before posting. Keep the human-check rule clearly explained and never argue it away. Watch reports hourly; do not feed a fight by promising features | If the thread is hostile and joins bring no writing, stop channel experiments for two weeks, keep building with the working groups, and do not repost |
| **Founder time** | Operator over an hour a day on manual invites and moderation; rota gaps; review skipped | Batch invites weekly; group codes and the waitlist remove manual joining; rota of two founders per day; one 30-minute Monday review; scripts (`stats`, `recent`) instead of manual SQL. Automate only what the group proves it needs | If the weekly routine cannot be done in the scheduled time for two weeks, freeze new groups and drop to one experiment until it fits |

Also from the playbook, unchanged: keep anonymity accountability server-side, never fake counts or a waitlist, never use AI copy, bots, bought invites or fake scarcity. If a tactic needs any of those, we do not run it.

## 9. First 7 days checklist

Under an hour a day. Do not skip the check-in, and do not invite group 1 before the founders pass their bar.

**Day 1 (45 min):**
- Confirm the public URL, `APP_ORIGIN`, HTTPS and a fresh `npm run backup`.
- Write the list of 20 founding names (connectors and mavens across target groups 1-4).
- Run `npm run moderate -- invite 20`. Read the links. Post one seed prompt yourself (typed, not pasted) so the wall is not empty.
- Create the founding chat and the shared doc with the 7-day prompt queue.

**Day 2 (45 min):**
- Send 8-10 personal invite DMs (section 3 template), spaced out, not a blast.
- Join each new member's first prompt or answer with one real answer.
- Note any friction in `/join/CODE`, name or passkey.

**Day 3 (45 min):**
- Send the remaining 10-11 invite DMs.
- Post the first "Today's prompt" at the fixed time. Share its permalink in the founding chat.
- Ask two founders to be on call tomorrow (answer anything open after 2 hours).

**Day 4 (40 min):**
- Check `npm run moderate -- recent 50`: answer or assign every unanswered prompt.
- Reply to anyone who has not joined; ask if the link or passkey gave trouble.
- Run `npm run moderate -- stats 7` for a baseline; write the numbers in the log.

**Day 5 (45 min):**
- Post the daily prompt. Thank the first people who answered other people's prompts.
- Collect 2-3 launch-group candidates from the founders: which room, who hosts, what hour.
- Draft the launch-hour runbook (T-1 prompts, T hour, T+2 answers).

**Day 6 (40 min):**
- Ask the founding group for one prompt and two answers each if they have not yet.
- Review `npm run moderate -- reported`; handle anything early.
- Confirm the first group's host and launch hour (aim for week 3).

**Day 7 (50 min):**
- Complete the week-1 pass-bar check: joins (goal 15/20), founders who posted a prompt and an answer (goal 10), founders who invited a writer (goal 5).
- Do the first Monday-style review: `stats 7`, `stats 28`, `reported`, `recent 50`. Write what moved, what we try next, what we stopped.
- If the bar is met, create the first group code (`npm run moderate -- group <label> 30 48`) and send the launch announcement. If not, spend week 2 fixing answers and density before any group code.
