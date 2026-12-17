# Spec 002 — Growth Playbook

TwoTable grows one group at a time. We choose people, not ads. We ask for writing, not clicks.

This is a plan, not a feature list. It uses what the product already is: invite-only,
5 codes per member, passkeys, no AI text, no likes, no algorithm, anonymous posts allowed,
prompt permalinks with share previews. It never trades those promises for growth.

Facts from books, talks and case studies are from memory. Anything marked **(verify)** must be
checked before it is quoted or repeated outside this spec. No invented quotes or statistics.

## 1. The tipping point for TwoTable

The tipping point is simple: a first-time visitor lands on the wall (usually a prompt permalink
or the home page), sees fresh answers written by people that day, and wants to write one.

It is not signups. It is not page views. It is not a viral spike.

Numeric targets, measured over a 7-day window unless noted:

- **Viral coefficient >= 1.0.** New activated invitees in the window divided by active members
  at the start of the window. At 1.0 each active member brings one new writer, so the wall
  grows without operator invites.
- **Unanswered prompt share <= 10%.** Share of prompts created in the window that still have
  zero answers 24 hours after posting.
- **Median time to first answer < 3 hours.** Measured over prompts created in the window that
  got at least one answer, using the first answer's timestamp minus the prompt's timestamp.

Supporting targets that tell us the three above are real:

- **Activation rate >= 50%.** Share of people who join with an invite and write at least one
  prompt or answer (typed or spoken) within 7 days.
- **Answers per prompt >= 3** for prompts older than 7 days.
- Weekly active writers grow week over week during a launch.

Definitions used everywhere below:

- **Active member:** a member who wrote at least one prompt or answer in the last 7 days.
- **Activated invitee:** a member who joined with an invite code and wrote at least one prompt
  or answer within 7 days of joining.
- **Viral coefficient:** activated invitees in the window / active members at the start of the
  window.

Anti-targets: we do not count signups without posts, a burst of traffic from one post, shares
that bring no joins, or a controversial prompt that brings angry replies.

## 2. Principles and their sources

### Malcolm Gladwell, The Tipping Point (2000) and Revenge of the Tipping Point (2024)

The Tipping Point names three rules: the law of the few (connectors, mavens, salesmen), the
stickiness factor, and the power of context. Small changes in messenger, message and setting
can make something spread. Duncan Watts' critique: simulations found that whether something
tips depends more on the structure of the network and on many easily influenced people than on
a few special influencers (verify exact studies and wording). Revenge of the Tipping Point adds
the "magic third": when a minority reaches about one third of a group, it can shift the whole
group's norms (verify the exact fraction and the study behind it). For TwoTable: the founding
20 should include connectors (people who know everyone in a group) and mavens (people others
ask for good questions); prompts must be sticky (good answers, fast); context is the group and
the launch hour, not the whole internet. The magic third says a group feels alive when roughly
a third of the people in the room are writing, so pick groups where 10+ writers are a visible
share of the room.

### Jonah Berger, Contagious (2013)

Contagious gives six traits of shareable things, STEPPS: Social currency, Triggers, Emotion,
Public, Practical value, Stories. For TwoTable: a good answer is social currency because it
makes the writer look thoughtful; prompts that touch everyday life are triggers; answers carry
emotion; public means prompt permalinks with share previews so each prompt is a visible page
that links back; the story is "written by people, not AI". Practical value matters least here:
a prompt should make someone want to answer, not be useful.

### Robert Cialdini, Influence (1984)

Influence describes automatic compliance triggers including scarcity and social proof (plus
reciprocity, commitment and consistency, liking, and authority; unity was added in later
editions — verify). For TwoTable: use only the honest version. Invite codes and the 5-per-member
code quota are real scarcity. A wall with fresh, named and anonymous answers is real social
proof. Never fake counts, never sell invites, never invent a waitlist. Reciprocity is the
invite loop: people who were invited and got a good answer tend to invite others, which the
"invited 4 writers" stat simply makes visible.

### BJ Fogg behaviour model

Fogg's model is B = MAP: behaviour happens when motivation, ability, and a prompt converge at
the same moment. For TwoTable: lower the ability cost (one-tap passkey sign-in, answer box
under every prompt, 2–2000 characters, Speak for dictation, no passwords or email); raise
motivation (good questions, fast good answers, visible contribution counts); add prompts at
the right moment (a friend's invite link, prompt of the day, a share card) and not through
push spam. When nobody writes, ask which of M, A, or P is missing before building a feature.

### Eugene Wei, "Status as a Service" (2019, verify)

Wei argues that social products are status markets. Users do proof-of-work (posting, editing,
inviting) to earn status, and a new network must give newcomers a real chance to earn some.
Status has to be legible and the product needs utility or a status game from day one.
For TwoTable: writing a good answer is the proof of work. Status comes from contribution counts
without a like counter: "invited 4 writers", "answered 30 prompts", visible on My posts and on
a member's public stats. No likes, no follower counts, no ranking, so status stays earned and
readable instead of becoming a popularity contest.

### Andrew Chen, The Cold Start Problem (2021)

Chen's atomic network is the smallest network that can sustain itself. Launch one atomic
network at a time, make it work, then expand to adjacent networks. For TwoTable: an atomic
network is one group — a friend circle, an office floor, a class, a team, a club — with enough
writers to fill the wall and answer new prompts within hours. Don't announce to everyone. Pick
the next group next to a working one, usually through invites from its members.

### Paul Graham, "Do Things That Don't Scale" (2013)

Graham says startups should recruit users by hand, do manual work for early users, and delight
them; scale comes later. For TwoTable: hand-pick the founding 20, send each invite personally,
check in on day one, have the founding group answer every early prompt, hand-write the prompt
of the day, and run moderation by hand. Automate only what the group proves it needs.

## 3. Nikita Bier playbook

Background: Nikita Bier founded tbh (anonymous compliments and polls for high schools, acquired
by Facebook) and Gas (positive anonymous compliments for schools, acquired by Discord; verify
details). Since 2025 he is head of product at X.

What the playbook is known for:

- **Density per group.** Pick one group and make it feel full. An app used by one person in a
  class feels empty; the same app used by a third of the class feels alive. Bier has described
  targeting a single school or community before expanding (verify exact thresholds per talk).
- **Timed launches.** Launch at a chosen hour when the group is together or online, with seed
  users and content ready, instead of a quiet rollout. The first visit should show a full wall.
- **Positive emotion.** tbh and Gas were built on compliments: the product made people feel
  good, so they shared it. (Verify product details.)
- **Onboarding testing.** Bier is known for testing first-run flows hard: many small changes,
  measured, with friction removed. (Verify specific stories and numbers.)
- **Speed.** Small team, fast shipping, tight feedback loops. Test, read the number, change.

What TwoTable adopts:

- **Density** — one group at a time until it has 10+ active writers.
- **Timed launch** — a fixed launch hour with the founding group online and ready to answer.
- **Onboarding testing** — test the `/join/CODE` page, name + passkey setup, and the first
  prompt/answer flow, and remove friction at each step.

What TwoTable rejects:

- **Compulsive notifications** — no streak guilt, no "someone answered, come back now" push
  spam, no fake urgency. The daily rhythm comes from the prompt of the day, not from pressure.
- **Approval loops** — no gating content or reveals behind posting or inviting, no "post to see
  who liked you", no waiting room for reading. Anyone can read the wall without an account.

Why: TwoTable's promise is a calm, human wall with no algorithm and no likes. Compulsive loops
raise short-term engagement by making people feel anxious, and approval loops add friction that
the invite code and passkey already handle. Keep the positive emotion. Leave the dark patterns.

## 4. Case studies, one lesson each

- **Lobsters — public invite tree.** Lobsters shows who invited whom as a visible tree, so
  trust is inherited and every account has a line of accountability (verify UI details).
  Lesson for TwoTable: the inviter relationship is already stored and `npm run moderate -- user`
  shows the branch; surface "invited by" and "invited N writers" as status, and use
  `ban --branch` to remove a bad branch in one action.
- **MetaFilter — $5 friction.** MetaFilter charged a one-time $5 signup fee, which cut spam and
  selected for committed posters. Lesson for TwoTable: small friction protects quality. Our
  friction is the invite code, the passkey, and human-typed text. Keep it. Don't add a price.
- **Hacker News — moderation.** Hacker News is plain, fast, and heavily moderated; its tone was
  set by its founders and moderators early and enforced consistently. Lesson for TwoTable:
  moderation is a growth function, not cleanup. The founding group and the operator set the
  tone in the first weeks. Reports (3 distinct people hide an item) and fast operator removal
  protect the wall.
- **Yik Yak — campus rollout, died from anonymous harassment.** Yik Yak spread campus by
  campus through anonymous local boards, then became known for bullying and harassment and was
  shut down (verify timeline). Lesson for TwoTable: anonymity + density + no accountability
  turns toxic. Keep the real user id server-side, never expose it, keep reports and branch
  bans, and slow down if a group turns hostile. Growth must be slower than harm.
- **Clubhouse / Gmail — invites.** Gmail launched invite-only and grew one invite at a time;
  Clubhouse used invite scarcity to create demand but its exclusivity faded when it opened up
  (verify details). Lesson for TwoTable: invites create a controlled, high-signal launch. Open
  in waves tied to density, give each member a few codes (we give 5), and measure activation,
  not signups. Scarcity alone is not retention.
- **BeReal — one shared daily moment.** BeReal sent one notification a day and everyone posted
  within a short window, creating one shared moment with friends (verify exact window). Lesson
  for TwoTable: a single shared daily rhythm beats many feeds. We take the shared moment
  (prompt of the day) and leave the push notification.
- **Wordle — shareable non-spoiler grid.** Wordle gave one puzzle a day and a grid of colored
  squares that showed how you did without spoiling the answer. Lesson for TwoTable: a share
  format that shows something real without dumping everything spreads itself. The share card
  for one answer should show the prompt and the answer excerpt, not the whole thread, with one
  link back. One prompt of the day gives everyone the same thing to talk about.

## 5. Experiments

Run one experiment at a time. Every pass bar is checked with the weekly stats and the
founding-group log. If an experiment fails its pass bar, fix the product or the group before
adding people.

### (a) Hand-picked founding 20 (connectors and mavens)

- **Hypothesis:** 20 chosen people who know and talk to others seed the first groups and set a
  generous writing culture better than an open waitlist.
- **What to build:** a list of 20 people — connectors who know many people in target groups,
  mavens whom others ask for questions and recommendations. Create 20 operator invites with
  `npm run moderate -- invite 20` and send each one personally with a short note. Add a
  one-line welcome checklist (post one prompt, answer two) and a founding group chat where we
  ask each other to answer.
- **Metric:** joins within 7 days; founding members who posted at least 1 prompt and 1 answer
  in week 1; invites they sent and activated; active writers in week 2.
- **Pass bar:** at least 15 of 20 join; at least 10 post both a prompt and an answer within
  7 days; at least 5 have invited one person who writes.

### (b) One group at a time with a launch hour

- **Hypothesis:** a launch timed to one group's active hour, with founders online and prompts
  pre-filled, gives the first visitors a full wall. Spreading across many groups gives everyone
  an empty wall.
- **What to build:** one group per launch (friend circle, office floor, class, team, Discord),
  sized roughly 30–100 people. Pick a launch hour. Before it, the founding group posts 8–10
  prompts. At the hour, everyone is online and answers prompts. Hand out invites right before
  the hour (member codes or operator invites). Write a small runbook: T-1 day founding group
  posts prompts; T launch hour; T+2 hours answer every prompt still unanswered.
- **Metric:** join rate from codes shared in the first 24 hours; distinct writers in the group
  in 24 hours; unanswered share; median time to first answer for that day's prompts.
- **Pass bar:** at least 10 distinct writers from the group in 24 hours; at least 80% of launch
  prompts have an answer by the end of hour 2; median time to first answer under 2 hours.

### (c) Prompt of the day

- **Hypothesis:** one shared question a day lowers the cost to write and gives everyone the
  same thing to answer, like the shared moments in BeReal and Wordle but with no push pressure.
- **What to build:** a prompt written by a founding member or the operator, posted at the same
  time each day and labelled "Today's prompt" on the wall. Prepare a 7-day queue and a monthly
  list of topics by hand. No AI-generated prompts. Share the daily prompt permalink in the
  founding chat and on the group's channel.
- **Metric:** answers per daily prompt within 24 hours; distinct answerers; median minutes to
  first answer; unanswered share.
- **Pass bar:** at least 5 distinct answerers within 24 hours on at least 5 of 7 days; median
  time to first answer under 1 hour; unanswered share at zero for daily prompts.

### (d) Share card for a single answer

- **Hypothesis:** people share a specific answer when the link preview shows that answer, not
  just the prompt. Shared answers bring readers who want to write.
- **What to build:** answer-level share links with a URL the server can render (the existing
  `#answer-3` fragment never reaches the server, so add a path or query such as
  `/prompts/:id?answer=3` or `/answers/:id`). Server-rendered meta tags for the answer: prompt
  as title, answer excerpt as description, "written by a person on TwoTable" plus the author
  (never for anonymous answers). A Share button on each answer. A line on the page that writing
  is invite-only and the reader can ask a member for a code. Share text is the answer itself or
  a plain template, never AI copy.
- **Metric:** answer share taps; visits from answer share links; share-link visitors who join
  with a code; new activated members whose first visit was an answer share link.
- **Pass bar:** at least 20 answer shares in the first 2 weeks; at least 5 new activated members
  arrive through answer share links within 4 weeks; link previews render correctly in a card
  validator for prompt, non-anonymous answer and anonymous answer.

### (e) Status without likes

- **Hypothesis:** visible contribution counts ("invited 4 writers", "answered 30 prompts")
  satisfy the status need without a like counter or a comparison race, and they nudge members
  to invite and answer.
- **What to build:** contribution counts on `#/me` and on a member's public stats block next
  to their name or profile: prompts asked, prompts answered, writers invited (invitees who
  activated). Show "invited by" where both people agree to it. No like button, no leaderboard,
  no ranking, no downvotes. The invite page can show which codes produced writers.
- **Metric:** posting rate and invite rate of members after counters ship, compared with the
  week before; members who view stats and write again within 7 days; codes used per member.
- **Pass bar:** at least 30% of members who viewed their stats write again within 7 days; at
  least 10 members have invited 2+ activated writers by week 4.

### (f) Extra invite codes for members whose invitees activate

- **Hypothesis:** giving more capacity to people who bring active writers rewards the
  behaviour we want and moves the viral coefficient toward 1.
- **What to build:** when an invitee activates (writes within 7 days of joining), add +2 codes
  for the inviter, capped at 15 unused codes. Reward activation, not signup. Show a line on My
  posts: "invite someone who will write; earn more codes". Keep the rule simple and visible.
- **Metric:** viral coefficient; bonus codes granted and redeemed; activation rate of invitees
  from bonus-code holders; unanswered share.
- **Pass bar:** within 8 weeks, viral coefficient >= 1.0 with zero operator invites in the
  measured week; activation rate of invitees from bonus-code holders >= 60%.

### (g) Every early prompt answered within hours by the founding group

- **Hypothesis:** speed is part of the product. An answer within minutes rewards the asker and
  shows visitors the wall is alive. An unanswered prompt teaches people the wall is empty.
- **What to build:** a standby rota among the founding 20: two people on call each day. A
  shared way to see unanswered prompts (`npm run moderate -- recent 50` works today; build a
  simple "needs answers" view on the wall or via a script later). Target: first human answer
  within 60 minutes during waking hours. Every prompt unanswered after 2 hours gets one human
  answer from the rota, written by hand. No automated filler.
- **Metric:** median minutes to first answer; share of prompts answered within 2 hours;
  unanswered share after 24 hours.
- **Pass bar:** median time to first answer <= 2 hours over a 14-day window; at least 90% of
  prompts older than 24 hours have an answer; unanswered share <= 10%.

## 6. Measuring

The measuring command is:

```bash
npm run moderate -- stats [days]
```

`days` defaults to 7. The command does not exist in `scripts/moderate.ts` yet; this is its
spec. It reads the same `DATABASE_PATH` database (read-only), needs no schema change, and
prints a plain-text report:

- **Viral coefficient** — activated invitees in the window divided by active members at the
  start of the window. Show the raw counts too.
- **Activation rate** — invitees who wrote within 7 days of joining divided by invitees who
  joined in the window.
- **Answers per prompt** — answers created in the window divided by prompts created in the
  window.
- **Unanswered share** — prompts created in the window with zero answers 24 hours after
  posting, divided by prompts created in the window.
- **Median minutes to first answer** — median over prompts created in the window that received
  an answer, of (first answer time − prompt time). Print "no answered prompts" when empty.
- **Top inviters** — up to 10 members by activated invitees in the window: name (or user id),
  activated invitees, invites redeemed, unused codes.
- Also print: new members, active writers, prompts created, answers created, and reports opened
  per 100 posts. These are context, not targets.

Weekly review ritual (Monday, 20–30 minutes):

1. Run `npm run moderate -- stats 7` and `npm run moderate -- stats 28`. Compare with last
   week and write the numbers in a short log.
2. Pick the weakest of the three tipping-point targets (viral coefficient, unanswered share,
   median minutes to first answer). Pick one experiment from section 5 to move it.
3. Run `npm run moderate -- reported`. Review anything new. Use `who` and decide: `restore`,
   `remove`, or `ban` (with `--branch` when needed).
4. Read the newest prompts with `npm run moderate -- recent 50`. List unanswered prompts older
   than 2 hours and assign them to the rota.
5. Thank the top inviters personally. Grant bonus codes per experiment (f) where earned.
6. Decide if the current group passed its launch pass bar. If yes, name the next group and
   launch hour. If no, fix answers and density before adding people.
7. Record the decision in the log: what moved, what we try next, what we stopped.

Rules: never report signups or page views as a win. The three section 1 targets are the only
tipping test.

## 7. Where to watch

- **@nikitabier on X** — Bier's own posts on launches, density and onboarding. Take tactics,
  leave the compulsive mechanics.
- **Lenny's Newsletter** — product and growth interviews, including operators like Bier (verify
  specific issues). Look for onboarding and cold-start details.
- **andrewchen.com** — Andrew Chen's essays on network effects, cold start and early growth.
- **NFX Network Effects Manual** — a taxonomy of network effects; use it to check whether our
  invite loop is a real effect or just a referral.
- **Hacker News Show HN** — how technical, skeptical audiences react to a "written by people"
  wall. Read how other Show HN posts explain what is human and what is different.
- **Indie Hackers** — small-team growth numbers, retention stories and honest postmortems.
- **r/startups** — founder threads on invite-only launches, early communities and friction.

Use these sources for tactics, not for stats to copy. Check any number with **(verify)** before
it goes into a spec or a public post.

## 8. Risks

### Anonymity abuse (Yik Yak)

- **Risk:** anonymous posts plus a tight local group can turn into harassment, rumors and
  dogpiling. Yik Yak died from anonymous harassment (verify timeline). TwoTable allows
  anonymous posts by design.
- **Signal:** reports per 100 posts; complaints from members; one thread taking most reports;
  hostile first prompts in a new group.
- **Mitigation:** the real user id stays server-side and never leaves the API. 3 distinct
  reports hide an item. Watch `reported` daily during launches. Ban with `--branch` when a
  branch is rotten. Set the norms in the founding 20 and show them on the empty wall. No images.
  Founders report and answer fast. If a group turns hostile, pause its invites. Never unmask an
  anonymous writer publicly.
- **Kill rule:** if a group shows sustained harassment (3+ reports on more than 5% of posts, or
  a member reports targeted abuse), pause the group's growth experiment. Growth is slower than
  harm.

### Scarcity turning into a wall

- **Risk:** invite-only is a feature until it blocks interested people. 5 codes per member and
  invite-only writing can make the wall feel like a club and keep a willing writer out.
- **Signal:** unused invite links; people asking for codes; high read-to-join ratio; unused
  `invitesLeft`; invites concentrated in one member.
- **Mitigation:** every member has 5 codes; extra codes for activated invitees (experiment f);
  operator invites via `npm run moderate -- invite N` for people who ask; `/join/CODE` is one
  step; reading is always open. Measure activation and unmet demand. Do not remove the invite
  requirement for writing without a moderation replacement, because it protects quality and
  tone. Keep scarcity honest: no manufactured waitlists, no fake exclusivity.

### Growth tactics that break the human-only promise

- **Risk:** growth pressure tempts seeded AI answers, bot accounts, AI-generated prompts,
  automated DMs, fake members, engagement bait, or adding likes, a ranked feed, or streak
  notifications. Each breaks the product's promise: written by people, no AI text, no likes,
  no algorithm.
- **Rules:** every prompt and answer is typed or spoken by a person. The 50% typed-or-spoken
  check stays. The prompt-of-the-day queue is written by people. Share text is the human text
  or a plain template. No AI copy. No bots pretending to be members. No fake users, no bought
  invites, no spam. No likes, no ranking, no streak pressure. Status counters only.
- **Signal:** posts with a low typing ratio; new members who never answer but post links;
  feedback that the wall feels astroturfed.
- **Mitigation:** keep the friction; review early prompts and new members; log every growth
  experiment in the weekly report. Pre-agreed kill rule: if a tactic needs AI text, bots, or
  fake scarcity, we do not run it, whatever the lift.
