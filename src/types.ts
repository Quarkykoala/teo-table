/** Shared API + UI types for The Wall. */

/** Who is looking: a signed-in member, or a reader. Reading the wall needs no account. */
export interface WallUser {
  signedIn: boolean;
  displayName: string | null;
  invitesLeft: number;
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
