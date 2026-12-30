# Spec 010: Decision models behind the scenes

A decision model scores and chooses among what we give it. It cannot write, so nothing it produces is ever shown as someone's words. Built 2026-12-31, **off for real members**.

## Limits
- **Nothing here is on in production.** `createDecisionsFromEnv` returns nothing there, even with a key. Turning a feature on for members needs the operator's explicit yes and a `/privacy` that says so, in the same change.
- Locally, each feature is switched on by name: `OPENROUTER_API_KEY` plus `DECISION_FEATURES=matching,wall-review,wall-order,table-score`. A key alone turns on none of them.
- Requests go to Google's own servers only, with data collection refused (`src/server/decide.ts`).
- Rooms are never read. Anonymous posts are never joined to a person.
- Every feature has an answer of its own when the model is off, slow or down: today's rules.

## The features

| Name | Reads | Without a model |
| - | - | - |
| `matching` | Map quotes of two members who both turned reading on | Word list |
| map reading (spec 009) | A member's own map answers and named wall posts, after they turned reading on | Word rules |
| `wall-review` | The words of any new wall post, anonymous ones too, without the author | Members' reports, as today |
| `wall-order` | Map quotes of a member who turned reading on, and open wall questions by others, without authors | The wall's own order |
| `table-score` | Two finished answers at one table, and its question | Word meter |

`wall-review`, `wall-order` and `table-score` read words of people who did not turn reading on. Table answers are not public, so that one needs its own decision.

## Matching by meaning (`meaning.ts`)
1. Each thing on a map is sorted once into up to three subjects (`love_nodes.subjects`).
2. Code picks the likely pairs: same concept, same theme, or a subject in common, at most 60 per two people. In a made-up night of eight people that was 216 of 1,792 pairs.
3. The model scores those pairs from 0 to 2, many per request. Scores are saved in `love_bonds`, so a pair is asked about once.
- From 1.5 it is the same thing and counts fully; from 0.9 it is related and counts 35%; below that it is no match, even if a word is shared. A pair never asked about falls back to the word list.
- Code still does the rest: rarity (counting everyone who has it, in whatever words), blocks, bans, and who has met.
- The drop never waits for a model. Pairs are compared during the ten minutes before it. An overlap link waits four seconds at most. A visitor without a map is matched by words.
- Turning reading off deletes the subjects and scores.

## Map memory (`mapReader.ts`)
- The reader chooses among whole statements, alone or joined to their neighbours, so “Lighthouses, I have been to thirty one of them” keeps its lighthouses. Cut-out pieces are used on a map answer only when no whole statement will do, and never on a wall post.
- One request per wall post also decides whether it says anything lasting about its writer. Small talk is not remembered.
- Wall questions are read as well as answers. If the reader fails, the word rules take the post.
- The next question is asked with the options in both directions, because models lean towards the first.

## Wall review (`wallReview.ts`)
- Marks insults, threats, scams and spam in `wall_flags`. It never hides, reports, bans or tells anyone.
- `npm run moderate -- flagged` lists them. A person then uses `remove`, or `looks-fine` to clear the note.

## Wall order (`wallOrder.ts`)
- `GET /api/wall/suggested` gives five open questions. No page uses it yet.

## Table score (`tableScore.ts`)
- Only once both have answered, and never for a reported table. Drafts are never read, so the meter while typing is always the word meter.

## How well it works
Made-up examples that were not used for tuning, run once with Gemini Decision 2 (`scripts/decisions/`):

| | Today's rules | Model |
| - | - | - |
| Pairs judged right | 23 of 40 | 39 of 40 |
| Wall posts remembered or ignored rightly | 10 of 17 | 15 of 17 |
| Harmful posts found, harmless ones left alone | none found | 22 of 22 |
| Good questions in the first four, three people | 6 of 12 | 12 of 12 |
| Closer table gets the higher score | 25 of 44 | 44 of 44 |
| People seated on a night of eight | 6 | 8 |

- **Known misses:** “octopuses are smarter than my boss” with “I watch every deep-sea documentary” (0.83, just under the limit); “I apologise to furniture when I bump into it” and “Loyalty matters more to me than being right” are not remembered from the wall.
- These sets are small, in English, and written by the same hand as the questions. Expect real posts to do somewhat worse.
- **Jev 1.14** (TypeSafe) did about as well for roughly half the price: 39, 14, 22, 12 and 44 on the same rows. Gemini stays because only Google sees the requests.
- **Cost:** $0.0008 per person for that night, once. A wall post costs about $0.0001 for memory and review together, a suggested order $0.0002, a table $0.00004.
