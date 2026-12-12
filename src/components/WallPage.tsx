/** /#/ — the shared wall feed, reader hero, and prompt composer. */

import { KeyRound } from 'lucide-react';
import type { WallAnswer, WallPrompt, WallUser } from '../types';
import { CodeEntry } from './CodeEntry';
import { Composer } from './Composer';
import { NamePrompt } from './NamePrompt';
import { PromptCard } from './PromptCard';
import { RecoveryFlow } from './RecoveryFlow';
import { SketchHero } from './SketchHero';
import { WaitlistForm } from './WaitlistForm';

export type FeedStatus = 'loading' | 'ready' | 'error';

interface WallPageProps {
  me: WallUser | null;
  meError: string | null;
  sessionStatus: 'loading' | 'ready' | 'error';
  showHero: boolean;
  signedIn: boolean;
  signingIn: boolean;
  signInError: string | null;
  signInNotice: string | null;
  showRecovery: boolean;
  nameSkipped: boolean;
  prompts: WallPrompt[];
  nextBefore: number | null;
  feedStatus: FeedStatus;
  feedError: string | null;
  retryingWall: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  onSignIn: () => void;
  onNavigateToJoin: (code: string) => void;
  onToggleRecovery: () => void;
  onRecovered: (user: WallUser) => void;
  onCancelRecovery: () => void;
  onRetrySession: () => void;
  onNameSaved: (user: WallUser) => void;
  onSkipName: () => void;
  onPromptPosted: (posted: WallPrompt | null) => void;
  onAnswerPosted: (promptId: number, answer: WallAnswer | null) => void;
  onItemHidden: () => void;
  onRetryWall: () => void;
  onRetryRefresh: () => void;
  onLoadOlder: () => void;
}

export function WallPage({
  me,
  meError,
  sessionStatus,
  showHero,
  signedIn,
  signingIn,
  signInError,
  signInNotice,
  showRecovery,
  nameSkipped,
  prompts,
  nextBefore,
  feedStatus,
  feedError,
  retryingWall,
  loadingOlder,
  olderError,
  onSignIn,
  onNavigateToJoin,
  onToggleRecovery,
  onRecovered,
  onCancelRecovery,
  onRetrySession,
  onNameSaved,
  onSkipName,
  onPromptPosted,
  onAnswerPosted,
  onItemHidden,
  onRetryWall,
  onRetryRefresh,
  onLoadOlder,
}: WallPageProps) {
  return (
    <>
      {showHero ? (
        <SketchHero labelledBy="reader-heading">
          <p className="wall-kicker animate-editorial-up stagger-1">Written by people. Read by people.</p>
          <h1 className="wall-headline animate-editorial-up stagger-2" id="reader-heading">
            Ask the table something—<em>and hear real people answer.</em>
          </h1>
          <p className="wall-lede animate-editorial-up stagger-3">
            Anyone can read the wall. To ask or answer you need an invite from a member, so every
            voice here belongs to a real person someone vouched for.
          </p>
          <div className="sketch-hero-actions animate-editorial-up stagger-4">
            <button type="button" className="button-primary" onClick={onSignIn} disabled={signingIn}>
              <KeyRound className="button-icon" aria-hidden="true" />
              {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
            </button>
            <CodeEntry onNavigate={onNavigateToJoin} />
            <div className="recovery-link-row">
              <button
                type="button"
                className="link-button recovery-link-button"
                onClick={onToggleRecovery}
              >
                {showRecovery ? 'Hide account recovery' : 'Lost your passkey?'}
              </button>
            </div>
            {signInNotice ? (
              <p className="form-note" role="status">
                {signInNotice}
              </p>
            ) : null}
            {signInError ? (
              <p className="form-error" role="alert">
                {signInError}
              </p>
            ) : null}
          </div>
          {showRecovery ? (
            <RecoveryFlow onRecovered={onRecovered} onCancel={onCancelRecovery} />
          ) : null}
          <div className="animate-editorial-up stagger-4">
            <WaitlistForm showDivider />
          </div>
        </SketchHero>
      ) : null}
      <div className="wall-column">
        {!showHero ? (
          <section className="wall-intro">
            <p className="wall-kicker animate-editorial-up stagger-1">
              Written by people. Read by people.
            </p>
            <h1 className="wall-headline animate-editorial-up stagger-2">
              Ask the table something—<em>and hear real people answer.</em>
            </h1>
            <p className="wall-lede animate-editorial-up stagger-3">
              Every prompt and answer here is typed or spoken by a person. Read each other’s words, post
              under your name or anonymously, and take your time.
            </p>
          </section>
        ) : null}

        {meError ? (
          <div className="state-note state-error" role="alert">
            <p>Could not load your session. {meError}</p>
            <button
              type="button"
              className="button-secondary"
              onClick={onRetrySession}
              disabled={sessionStatus === 'loading'}
            >
              Try again
            </button>
          </div>
        ) : null}

        {signedIn && me && !me.displayName && !nameSkipped ? (
          <NamePrompt onSaved={onNameSaved} onSkip={onSkipName} />
        ) : null}

        {signedIn ? <Composer onPosted={onPromptPosted} /> : null}

        {feedStatus === 'loading' ? (
          <div className="state-note" role="status">
            Loading the wall…
          </div>
        ) : null}

        {feedStatus === 'error' ? (
          <div className="state-note state-error" role="alert">
            <p>Could not load the wall. {feedError}</p>
            <button
              type="button"
              className="button-secondary"
              onClick={onRetryWall}
              disabled={retryingWall}
            >
              Try again
            </button>
          </div>
        ) : null}

        {feedStatus === 'ready' && feedError ? (
          <div
            className="form-error flex flex-wrap items-center justify-between gap-3"
            style={{ marginBottom: '1.25rem' }}
            role="alert"
          >
            <span>{feedError}</span>
            <button
              type="button"
              className="button-secondary"
              onClick={onRetryRefresh}
              disabled={retryingWall}
            >
              Try again
            </button>
          </div>
        ) : null}

        {feedStatus === 'ready' && prompts.length === 0 && !feedError ? (
          <div className="state-note">The wall is empty. Ask the first question.</div>
        ) : null}

        {feedStatus === 'ready'
          ? prompts.map((prompt) => (
              <PromptCard
                key={prompt.id}
                prompt={prompt}
                signedIn={signedIn}
                onAnswerPosted={onAnswerPosted}
                onHidden={onItemHidden}
              />
            ))
          : null}

        {feedStatus === 'ready' && nextBefore !== null ? (
          <div className="older-row">
            <button
              type="button"
              className="button-secondary"
              onClick={onLoadOlder}
              disabled={loadingOlder}
            >
              {loadingOlder ? 'Loading older posts…' : 'Show older posts'}
            </button>
            {olderError ? (
              <p className="form-error" role="alert">
                {olderError}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
