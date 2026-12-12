/** The Wall route: hero for signed-out readers, composer, sort tabs, and feed of prompts. */

import { KeyRound } from 'lucide-react';
import { useRef, useState } from 'react';
import type { WallAnswer, WallPrompt, WallSort, WallUser } from '../types';
import { scrollAndFocusJoinTarget } from '../utils/focusJoin';
import { CodeEntry } from './CodeEntry';
import { Composer } from './Composer';
import { NamePrompt } from './NamePrompt';
import { PromptCard } from './PromptCard';
import { RecoveryFlow } from './RecoveryFlow';
import { SketchHero } from './SketchHero';
import { WaitlistForm } from './WaitlistForm';
import { WelcomeStrip } from './WelcomeStrip';

export type WallFeedStatus = 'loading' | 'ready' | 'error';

interface WallPageProps {
  me: WallUser | null;
  meError: string | null;
  sessionLoading: boolean;
  signedIn: boolean;
  showMemberUI: boolean;
  showHero: boolean;
  displayName: string;
  invitesLeft: number;
  nameSkipped: boolean;
  showWelcome: boolean;
  composerExpandSignal: number;
  sessionExpired: boolean;
  signingIn: boolean;
  signInNotice: string | null;
  signInError: string | null;
  prompts: WallPrompt[];
  sort: WallSort;
  feedStatus: WallFeedStatus;
  feedError: string | null;
  retryingWall: boolean;
  hasOlderPage: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  onSignIn: () => void;
  onSignedIn: (user: WallUser) => void;
  onClearSignInError: () => void;
  onNavigateToJoin: (code: string) => void;
  onRetrySession: () => void;
  onNameSaved: (user: WallUser) => void;
  onSkipName: () => void;
  onReauth: () => Promise<boolean>;
  onJumpToFirstAnswer: () => void;
  onShareInvite: () => void;
  onDismissWelcome: () => void;
  onPromptPosted: (posted: WallPrompt | null) => void;
  onSortChange: (nextSort: WallSort) => void;
  onRetryWall: (showLoading: boolean) => void;
  onOpenPrompt: (promptId: number) => void;
  onAnswerPosted: (promptId: number, answer: WallAnswer | null) => void;
  onItemHidden: () => void;
  onLoadOlder: () => void;
}

export function WallPage({
  me,
  meError,
  sessionLoading,
  signedIn,
  showMemberUI,
  showHero,
  displayName,
  invitesLeft,
  nameSkipped,
  showWelcome,
  composerExpandSignal,
  sessionExpired,
  signingIn,
  signInNotice,
  signInError,
  prompts,
  sort,
  feedStatus,
  feedError,
  retryingWall,
  hasOlderPage,
  loadingOlder,
  olderError,
  onSignIn,
  onSignedIn,
  onClearSignInError,
  onNavigateToJoin,
  onRetrySession,
  onNameSaved,
  onSkipName,
  onReauth,
  onJumpToFirstAnswer,
  onShareInvite,
  onDismissWelcome,
  onPromptPosted,
  onSortChange,
  onRetryWall,
  onOpenPrompt,
  onAnswerPosted,
  onItemHidden,
  onLoadOlder,
}: WallPageProps) {
  const [showRecovery, setShowRecovery] = useState(false);
  const joinActionsRef = useRef<HTMLDivElement>(null);

  const handleRequestJoin = (): void => {
    scrollAndFocusJoinTarget(joinActionsRef.current);
  };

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
          <div className="sketch-hero-actions animate-editorial-up stagger-4" ref={joinActionsRef}>
            <button type="button" className="button-primary" onClick={onSignIn} disabled={signingIn}>
              <KeyRound className="button-icon" aria-hidden="true" />
              {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
            </button>
            <CodeEntry id="invite-code-input" onNavigate={onNavigateToJoin} />
            <div className="recovery-link-row">
              <button
                type="button"
                className="link-button recovery-link-button"
                onClick={() => {
                  setShowRecovery((open) => !open);
                  onClearSignInError();
                }}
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
            <RecoveryFlow
              onRecovered={(user) => {
                setShowRecovery(false);
                onSignedIn(user);
              }}
              onCancel={() => setShowRecovery(false)}
            />
          ) : null}
          <div className="animate-editorial-up stagger-4">
            <WaitlistForm showDivider />
          </div>
        </SketchHero>
      ) : null}
      <div className={signedIn ? 'wall-column is-signed-in' : 'wall-column'}>
        {meError ? (
          <div className="state-note state-error" role="alert">
            <p>Could not load your session. {meError}</p>
            <button
              type="button"
              className="button-secondary"
              onClick={onRetrySession}
              disabled={sessionLoading}
            >
              Try again
            </button>
          </div>
        ) : null}

        {showMemberUI && me && !me.displayName && !nameSkipped ? (
          <NamePrompt
            onSaved={onNameSaved}
            onSkip={onSkipName}
            sessionExpired={sessionExpired}
            onReauth={onReauth}
          />
        ) : null}

        {signedIn && showWelcome ? (
          <WelcomeStrip
            displayName={displayName}
            invitesLeft={invitesLeft}
            hasPrompts={prompts.length > 0}
            onAnswerQuestion={onJumpToFirstAnswer}
            onShareInvite={onShareInvite}
            onDismiss={onDismissWelcome}
          />
        ) : null}

        {showMemberUI ? (
          <Composer
            onPosted={onPromptPosted}
            sessionExpired={sessionExpired}
            onReauth={onReauth}
            expandSignal={composerExpandSignal}
          />
        ) : null}

        <div className="wall-sort-bar">
          <div className="wall-sort-tabs" role="tablist" aria-label="Sort prompts">
            <button
              type="button"
              role="tab"
              aria-selected={sort === 'activity'}
              className={sort === 'activity' ? 'wall-sort-tab is-active' : 'wall-sort-tab'}
              onClick={() => onSortChange('activity')}
            >
              Recent activity
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sort === 'newest'}
              className={sort === 'newest' ? 'wall-sort-tab is-active' : 'wall-sort-tab'}
              onClick={() => onSortChange('newest')}
            >
              Newest prompts
            </button>
          </div>
          <p className="wall-sort-caption">
            {sort === 'activity' ? 'Ordered by latest human answer' : 'Ordered by newest prompt'}
          </p>
        </div>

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
              onClick={() => onRetryWall(true)}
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
              onClick={() => onRetryWall(false)}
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
                signedIn={showMemberUI}
                sessionExpired={sessionExpired}
                onReauth={onReauth}
                onOpenPrompt={onOpenPrompt}
                onAnswerPosted={onAnswerPosted}
                onHidden={onItemHidden}
                onRequestJoin={showHero ? handleRequestJoin : undefined}
              />
            ))
          : null}

        {feedStatus === 'ready' && hasOlderPage ? (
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

        {showHero && feedStatus === 'ready' ? (
          <section className="box join-card" aria-labelledby="wall-join-heading">
            <h2 className="box-head" id="wall-join-heading">
              Join the table
            </h2>
            <div className="box-body">
              <p className="help-text">
                Have an invite from a member, or already have a passkey? Sign in to ask a
                question or answer any prompt.
              </p>
              <div className="join-card-actions">
                <button
                  type="button"
                  className="button-primary"
                  onClick={onSignIn}
                  disabled={signingIn}
                >
                  <KeyRound className="button-icon" aria-hidden="true" />
                  {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                </button>
                <CodeEntry onNavigate={onNavigateToJoin} />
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
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
