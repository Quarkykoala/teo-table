# Spec 008: 18+, terms, privacy and data rights

TwoTable puts adult strangers in private conversation, so it needs an age rule, published terms, an honest privacy notice, and ways for people to take their data out or delete it. This is an engineering baseline, not legal advice: see "Needs a person" for what code cannot settle.

## 18+ and terms
- Joining needs two separate ticks, neither pre-ticked: "I am 18 or older" and "I agree to the Terms and have read the Privacy notice". The server refuses to start or finish a registration without both.
- Stored on `users`: `age_confirmed_at`, `terms_version`, `terms_accepted_at`. No birth date is collected.
- Members from before this spec, and everyone after `TERMS_VERSION` in `src/legal.ts` changes, see a card asking for the same two ticks. Until then the server refuses posting, answering, taking a table, saying yes to a room, sending messages and making invites (`403`, `code: "AGREEMENT_REQUIRED"`).
- Never blocked by the card: reading, signing in and out, leaving a room, reporting, passkeys, exporting data, deleting posts, deleting the account.
- It is a self-declaration, not age verification.

## Pages
- `/privacy` and `/terms`, linked from the footer on every page, the join form, the agreement card and the waitlist form.
- `OPERATOR_NAME` and `PRIVACY_CONTACT_EMAIL` fill in who runs the site and how to reach them. The server warns at startup in production while the email is missing, and the pages say it has not been added yet.
- The notice must match the code. Change both in the same commit, and raise `TERMS_VERSION` when the change matters to members.

## Data rights (My posts → Your data)
- **Download my data:** `GET /api/me/export`, JSON. Holds the member's own data only: never a partner's words, and never who reported or blocked them.
- **Delete my account:** `DELETE /api/me`. Immediate and permanent.
- Both need a passkey check from the last 15 minutes (`REAUTH_REQUIRED`).
- Deletion removes: name, country, passkeys, sessions, recovery codes, prompts (with the answers under them, as deleting a prompt already does), answers, table answers, room messages, room choices, pair blocks, unused invites, and the linked waitlist entry. An open room closes for the partner as "left".
- Deletion keeps: an empty user row (random id, dates, who invited them) so invite links and bans still add up; reports the member made; and, if someone reported them at a table or in a room, that answer or those messages until the reported-content limit below.
- For people who cannot sign in (banned, lost passkey), an operator runs `npm run moderate -- export <userId>` or `erase <userId>` after checking who is asking.

## Retention (hourly sweep, `src/server/retention.ts`)
| Data | Kept for |
| --- | --- |
| Room messages | 7 days after the room closes |
| Tables, table answers, room records | 30 days |
| Reported table answers and room messages | 180 days after the last report; then the text is deleted and only the report count stays |
| Waitlist email and note | 30 days after joining, expiry or unsubscribing; 12 months if never invited |
| Unsubscribed or bounced address | a one-way hash only, so it is not emailed again |
| Wall posts | until the author deletes them |

## Waitlist encryption
- With `WAITLIST_ENCRYPTION_KEY` set, startup encrypts any address stored before the key existed and re-hashes it. Suppression checks also try the old unkeyed hash, so earlier unsubscribes keep working.
- The key must never be lost or changed afterwards: encrypted addresses cannot be read without it.

## Third parties
- Fonts are served from our own site, so opening a page no longer sends the visitor's IP address to Google.
- Remaining: Railway (hosting, Singapore), Resend when we email a waitlist invite, and Hugging Face when someone first uses Speak and the voice model downloads.
- Only one cookie, for signing in. No analytics or adverts, so no cookie banner.

## Needs a person
1. A lawyer's review of `/terms` and `/privacy` for the countries TwoTable serves. Governing law is left out on purpose.
2. The operator's real name and a contact address that someone reads.
3. Named people who check reports, and how fast. Reports do not alert anyone today; see the README runbook.
4. Whether a self-declared age is enough where TwoTable is offered. Some places expect stronger checks or a written risk assessment for services where strangers can message.
5. Old backup files, which still hold deleted data until someone deletes them.
