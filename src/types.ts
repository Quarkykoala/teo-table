/** Shared API + UI types for The Wall. */

/** Who is looking: a signed-in member, or a reader. Reading the wall needs no account. */
export interface WallUser {
  signedIn: boolean;
  displayName: string | null;
  invitesLeft: number;
  /** ISO 3166-1 alpha-2 code the member picked for Table for two, or null while unset. */
  country?: string | null;
  /** True when this member still has to confirm they are 18+ and accept the current terms. */
  needsAgreement?: boolean;
  /** Only there when this member said yes to “Let AI read what I write” and it is available (spec 010). */
  suggestions?: true;
}

/** Who runs the site, for /privacy and /terms. Null while the operator has not set it. */
export interface OperatorInfo {
  /** Members are offered “Let AI read what I write”, so the privacy notice must explain it. */
  mapReading: boolean;
  name: string | null;
  contactEmail: string | null;
}

export interface InviteView {
  code: string;
  createdAt: string;
  /** The display name of whoever joined with it, or null while unused. */
  joinedName: string | null;
  joinedAt: string | null;
}

export interface InviteLookup {
  valid: boolean;
  /** Null for invites from the TwoTable team. */
  inviterName: string | null;
}

export interface PasskeyView {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
  current: boolean;
}

export interface RecoveryCodesStatus {
  remaining: number;
  total: number;
  generatedAt: string | null;
  needsReauth: boolean;
}

export interface GeneratedRecoveryCodes {
  codes: string[];
  remaining: number;
  generatedAt: string;
}

/** How a post was made: typed, dictated, or a dictation that was then edited by hand. */
export type InputMethod = 'typed' | 'spoken' | 'mixed';

export interface WallAnswer {
  id: number;
  author: string;
  anonymous: boolean;
  text: string;
  createdAt: string;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  inputMethod: InputMethod;
}

export type WallSort = 'activity' | 'newest';

export interface WallPrompt {
  id: number;
  /** Scheduled by TwoTable, so there is no human typing time to show. */
  scheduled?: boolean;
  author: string;
  anonymous: boolean;
  text: string;
  createdAt: string;
  lastActivityAt: string;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  inputMethod: InputMethod;
  answerCount: number;
  answers: WallAnswer[];
  hidden?: boolean;
}

export interface WallPage {
  prompts: WallPrompt[];
  /** Today's shared thread is a normal prompt. Only the first page needs its id. */
  daily?: { promptId: number | null; refreshAt: number };
  nextBefore: number | null;
  nextCursor: string | null;
}

export interface MeAnswer extends WallAnswer {
  promptId: number;
  promptText: string;
}

export interface MePosts {
  prompts: WallPrompt[];
  answers: MeAnswer[];
}

export interface PostInput {
  text: string;
  anonymous: boolean;
  composeMs: number;
  keystrokes: number;
  /** Milliseconds of recorded speech that went into the text (0 if none). */
  spokenMs?: number;
  /** Characters inserted from dictation (0 if none). */
  spokenChars?: number;
}

export type ReportItemType = 'prompt' | 'answer';

export interface ReportResult {
  hidden: boolean;
  reportCount: number;
}

export interface WaitlistResponse {
  ok: boolean;
  message: string;
}

// ---------- table for two ----------

/** One side's answer at a table. The partner's stays hidden until the reveal. */
export interface TableAnswer {
  body: string;
  composeMs: number;
}

export interface TableView {
  id: string;
  prompt: string;
  /** ISO 3166-1 alpha-2 code the viewer picked. */
  myCountry: string;
  /** ISO 3166-1 alpha-2 code of the partner; shown only as a country, never a name. */
  partnerCountry: string;
  /** When the 15-minute table runs out, in ms since the epoch. */
  expiresAt: number;
  mySubmitted: boolean;
  partnerSubmitted: boolean;
  meter: number | null;
  revealed: boolean;
  expired: boolean;
  myAnswer: TableAnswer | null;
  /** Null until revealed, after expiry, or once the viewer reports the table. */
  partnerAnswer: TableAnswer | null;
  /** The room offer after the reveal (spec 007); null when no room is offered to the viewer. */
  roomInvite: RoomInviteState | null;
}

/** The viewer's side of the room offer. Never says what the partner decided. */
export type RoomInviteState =
  | { state: 'open'; expiresAt: number }
  | { state: 'waiting'; expiresAt: number }
  | { state: 'declined' }
  | { state: 'lapsed' }
  | { state: 'opened'; roomId: string };

export type RoomClosedReason = 'left' | 'partner_left' | 'expired' | 'reported';

export interface RoomMessage {
  id: number;
  mine: boolean;
  body: string;
  createdAt: number;
}

export interface RoomView {
  id: string;
  /** Where the two met: Table for two, or the nightly drop. */
  kind: 'two' | 'drop';
  prompt: string;
  /** ISO code; the partner is only ever shown as a country. */
  partnerCountry: string;
  openedAt: number;
  expiresAt: number;
  closed: null | { reason: RoomClosedReason };
  /** Messages newer than the `after` id that was asked for; empty once the room has closed. */
  messages: RoomMessage[];
}

export interface RoomCurrent {
  status: 'none' | 'open' | 'closed';
  room?: RoomView;
}

export type TableStatus = 'none' | 'waiting' | 'seated';

export interface TableCurrent {
  status: TableStatus;
  table?: TableView;
}

export interface TableJoinResult {
  status: 'waiting' | 'seated';
  table?: TableView;
}

export interface TableDraftResult {
  meter: number | null;
}

export interface TableAnswerInput {
  body: string;
  composeMs: number;
  keystrokes: number;
  spokenChars?: number;
  spokenMs?: number;
}

export interface TableReportResult {
  reported: boolean;
}

// ---------- the Identity Map and the nightly drop (spec 009) ----------

export type MapCategory = 'Rituals' | 'Obsessions' | 'Values' | 'Quirks';

export interface LoveNodeView {
  id: number;
  /** The member's own words. */
  quote: string;
  category: MapCategory;
  /** The sentence around the quote; only ever sent to its owner. */
  said: string | null;
  /** Higher is rarer. Sets the size of the star. */
  rarity: number;
  /** How many other members have the same thing. */
  others: number;
  /** When it joined the map. */
  addedAt: number | null;
  /** How many answers it has come up in. */
  mentions: number;
  /** The kind of wall post it came from, if it did. */
  fromWall: 'answer' | 'prompt' | null;
}

export interface LoveMapView {
  /** Non-empty maps of live members, including the owner. */
  mapCount: number;
  nodes: LoveNodeView[];
  /** Pairs of node ids that belong together. Every thing on a map is connected to something. */
  links: Array<[number, number]>;
  growth: {
    /** Question ids, the next one first. */
    questions: string[];
    /** When the next question opens, or null when it is open now. */
    opensAt: number | null;
    /** Next local midnight in the drop time zone. */
    refreshAt: number;
    full: boolean;
  };
  /** The member said yes to “Let AI read what I write”, in its current wording. */
  reading: boolean;
  shareToken: string | null;
}

export interface MapAnswerInput {
  question: string;
  text: string;
  composeMs: number;
  keystrokes: number;
  spokenMs: number;
  spokenChars: number;
}

export interface GrowResult {
  map: LoveMapView;
  /** Ids of new things, and of things already there that came up again. */
  added: number[];
  returned: number[];
}

export interface OverlapView {
  shared: Array<{ mine: string; theirs: string; category: MapCategory }>;
  myMystery: string | null;
  theirMystery: string | null;
}

export interface OverlapResult extends OverlapView {
  score: number;
}

export type DropSitProblem = 'map' | 'country' | 'blocked' | 'room';

export interface DropTableView extends OverlapView {
  id: string;
  partnerCountry: string;
  expiresAt: number;
  expired: boolean;
  myQuestion: string | null;
  roomId: string | null;
}

export interface DropState {
  /** The server's clock, so countdowns don't depend on the visitor's. */
  now: number;
  nextDropAt: number;
  seated: boolean;
  outcome: 'unmatched' | 'busy' | 'missed' | null;
  waiting: number;
  problem: DropSitProblem | null;
  table: DropTableView | null;
}

export interface SharedMapInfo {
  name: string | null;
  /** True when the viewer owns this map. */
  own: boolean;
  hasMap: boolean;
}
