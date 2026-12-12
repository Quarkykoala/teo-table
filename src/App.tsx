/** The Wall: one shared, reverse-chronological feed of human prompts and answers. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getMe, getWall, signOut } from './api';
import { executeSignOut } from './utils/signOut';
import { CodeEntry } from './components/CodeEntry';
import { Composer } from './components/Composer';
import { Header, type WallRoute } from './components/Header';
import { JoinPage } from './components/JoinPage';
import { MePage } from './components/MePage';
import { NamePrompt } from './components/NamePrompt';
import { PromptCard } from './components/PromptCard';
import { RecoveryFlow } from './components/RecoveryFlow';
import { SketchHero } from './components/SketchHero';
import { WaitlistForm } from './components/WaitlistForm';
import { KeyRound } from 'lucide-react';
import { PASSKEY_SIGNIN_CANCELLED_NOTE, PasskeyCancelled, signInWithPasskey } from './passkey';
import type { WallAnswer, WallPrompt, WallUser } from './types';
import { scrollAndFocusJoinTarget } from './utils/focusJoin';
import { readSessionHint, shouldShowHero, writeSessionHint } from './utils/sessionHint';
import { parseLocation, type WallLocation } from './utils/location';

const WALL_PAGE_SIZE = 20;

type FeedStatus = 'loading' | 'ready' | 'error';
type SessionStatus = 'loading' | 'ready' | 'error';

function readLocation(): WallLocation {
  return parseLocation(window.location.pathname, window.location.hash);
}

/** Leave /join/CODE for the wall without a reload, so the invite link is not left in the bar. */
function goToWall(): void {
  window.history.replaceState(null, '', '/#/');
}

function answersOf(prompt: WallPrompt): WallAnswer[] {
  return Array.isArray(prompt.answers) ? prompt.answers : [];
}

function withAnswer(prompt: WallPrompt, answer: WallAnswer): WallPrompt {
  const answers = answersOf(prompt);
  if (answers.some((existing) => existing.id === answer.id)) {
    return prompt;
  }
  const answerCount = typeof prompt.answerCount === 'number' ? prompt.answerCount : answers.length;
  return { ...prompt, answers: [...answers, answer], answerCount: answerCount + 1 };
}

function isUsablePrompt(value: WallPrompt | null): value is WallPrompt {
  return value !== null && typeof value.id === 'number' && typeof value.text === 'string';
}

function isUsableAnswer(value: WallAnswer | null): value is WallAnswer {
  return value !== null && typeof value.id === 'number' && typeof value.text === 'string';
}

export default function App() {
  const [location, setLocation] = useState<WallLocation>(readLocation);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [likelySignedIn] = useState<boolean>(() => readSessionHint());
  const [signInNotice, setSignInNotice] = useState<string | null>(null);
  const [showRecovery, setShowRecovery] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [me, setMe] = useState<WallUser | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const [meError, setMeError] = useState<string | null>(null);
  const [nameSkipped, setNameSkipped] = useState(false);
  const sessionRequestRef = useRef(0);

  const [prompts, setPrompts] = useState<WallPrompt[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('loading');
  const [feedError, setFeedError] = useState<string | null>(null);
  const [retryingWall, setRetryingWall] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const joinActionsRef = useRef<HTMLDivElement>(null);
  const hasLoadedRef = useRef(false);
  const wallRequestSeqRef = useRef(0);

  const loadWall = async (showLoading: boolean): Promise<void> => {
    const requestSeq = ++wallRequestSeqRef.current;
    if (showLoading) {
      setFeedStatus('loading');
    }
    setRetryingWall(true);
    setFeedError(null);

    try {
      const page = await getWall(null, WALL_PAGE_SIZE);
      if (wallRequestSeqRef.current !== requestSeq) {
        return;
      }
      hasLoadedRef.current = true;
      setPrompts(page.prompts);
      setNextBefore(page.nextBefore);
      setFeedStatus('ready');
    } catch (err) {
      if (wallRequestSeqRef.current !== requestSeq) {
        return;
      }
      setFeedError(errorMessage(err));
      setFeedStatus(showLoading || !hasLoadedRef.current ? 'error' : 'ready');
    } finally {
      if (wallRequestSeqRef.current === requestSeq) {
        setRetryingWall(false);
      }
    }
  };

  useEffect(() => {
    const handleChange = (): void => setLocation(readLocation());
    window.addEventListener('hashchange', handleChange);
    window.addEventListener('popstate', handleChange);
    return () => {
      window.removeEventListener('hashchange', handleChange);
      window.removeEventListener('popstate', handleChange);
    };
  }, []);

  const loadSession = useCallback(async (): Promise<void> => {
    const requestId = ++sessionRequestRef.current;
    setSessionStatus('loading');

    try {
      const user = await getMe();
      if (sessionRequestRef.current !== requestId) {
        return;
      }
      writeSessionHint(user.signedIn === true);
      setMe(user);
      setMeError(null);
      setSessionStatus('ready');
    } catch (err: unknown) {
      if (sessionRequestRef.current !== requestId) {
        return;
      }
      setMeError(errorMessage(err));
      setSessionStatus('error');
    }
  }, []);

  useEffect(() => {
    void loadSession();
    return () => {
      sessionRequestRef.current += 1;
    };
  }, [loadSession]);

  useEffect(() => {
    // The wall is loaded once on mount; later refreshes go through the handlers below.
    void loadWall(true);
  }, []);

  const handleLoadOlder = async (): Promise<void> => {
    if (nextBefore === null || loadingOlder) {
      return;
    }

    setLoadingOlder(true);
    setOlderError(null);

    try {
      const page = await getWall(nextBefore, WALL_PAGE_SIZE);
      setPrompts((previous) => {
        const known = new Set(previous.map((prompt) => prompt.id));
        const older = page.prompts.filter((prompt) => !known.has(prompt.id));
        return [...previous, ...older];
      });
      setNextBefore(page.nextBefore);
    } catch (err) {
      setOlderError(errorMessage(err));
    } finally {
      setLoadingOlder(false);
    }
  };

  const handlePromptPosted = (posted: WallPrompt | null): void => {
    if (!isUsablePrompt(posted)) {
      void loadWall(false);
      return;
    }

    const created: WallPrompt = posted;
    hasLoadedRef.current = true;
    setPrompts((previous) => [created, ...previous.filter((prompt) => prompt.id !== created.id)]);
    setFeedError(null);
    setFeedStatus('ready');
  };

  const handleAnswerPosted = (promptId: number, answer: WallAnswer | null): void => {
    if (!isUsableAnswer(answer)) {
      void loadWall(false);
      return;
    }

    const posted: WallAnswer = answer;
    setPrompts((previous) =>
      previous.map((prompt) => (prompt.id === promptId ? withAnswer(prompt, posted) : prompt)),
    );
  };

  const handleItemHidden = (): void => {
    void loadWall(false);
  };

  const handleNameSaved = (user: WallUser): void => {
    sessionRequestRef.current += 1;
    setMe(user);
    setMeError(null);
    setSessionStatus('ready');
    setNameSkipped(true);
    // Your own posts now carry the new name, so pick that up in the feed.
    void loadWall(false);
  };

  const signedIn = sessionStatus === 'ready' && me?.signedIn === true;
  const displayName = me && me.displayName ? me.displayName : 'Someone';
  // My posts is for members; a reader who lands there is redirected to the wall once session resolves.
  const route: WallRoute =
    location.route === 'me' && sessionStatus === 'ready' && !signedIn ? 'wall' : location.route;
  const showHero =
    sessionStatus === 'error' ||
    (sessionStatus === 'loading' && meError !== null) ||
    shouldShowHero(me, likelySignedIn);

  useEffect(() => {
    if (location.route === 'me' && sessionStatus === 'ready' && !signedIn) {
      goToWall();
      setLocation({ route: 'wall', inviteCode: null });
    }
  }, [location.route, sessionStatus, signedIn]);

  const handleSignedIn = (user: WallUser): void => {
    writeSessionHint(user.signedIn === true);
    sessionRequestRef.current += 1;
    setMe(user);
    setMeError(null);
    setSessionStatus('ready');
    setSignInError(null);
    setSignInNotice(null);
    setSignOutError(null);
    // Your own posts may now show as yours; refresh.
    void loadWall(false);
  };

  const handleSignIn = async (): Promise<void> => {
    if (signingIn) {
      return;
    }
    setSigningIn(true);
    setSignInError(null);
    setSignInNotice(null);
    if (location.route !== 'wall') {
      goToWall();
      setLocation({ route: 'wall', inviteCode: null });
    }
    try {
      handleSignedIn(await signInWithPasskey());
    } catch (err) {
      if (err instanceof PasskeyCancelled) {
        setSignInNotice(PASSKEY_SIGNIN_CANCELLED_NOTE);
      } else {
        setSignInError(errorMessage(err));
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleJoined = (user: WallUser): void => {
    goToWall();
    setLocation({ route: 'wall', inviteCode: null });
    handleSignedIn(user);
    window.scrollTo(0, 0);
  };

  const handleNavigateToJoin = (code: string): void => {
    window.history.pushState(null, '', `/join/${encodeURIComponent(code)}`);
    setLocation({ route: 'join', inviteCode: code });
    window.scrollTo(0, 0);
  };

  const handleReplaceJoinCode = (code: string): void => {
    window.history.replaceState(null, '', `/join/${encodeURIComponent(code)}`);
    setLocation({ route: 'join', inviteCode: code });
  };

  const handleNavigateToWall = (): void => {
    window.history.pushState(null, '', '/#/');
    setLocation({ route: 'wall', inviteCode: null });
    window.scrollTo(0, 0);
  };

  const handleSignOut = async (): Promise<void> => {
    if (signingOut) {
      return;
    }
    setSigningOut(true);
    setSignOutError(null);
    try {
      const outcome = await executeSignOut({ signOut, getMe });
      if (outcome.signedOut) {
        writeSessionHint(outcome.user.signedIn === true);
        sessionRequestRef.current += 1;
        setMe(outcome.user);
        setMeError(null);
        setSessionStatus('ready');
        goToWall();
        setLocation({ route: 'wall', inviteCode: null });
      } else {
        setSignOutError(outcome.error);
      }
    } finally {
      setSigningOut(false);
    }
  };

  const handleRequestJoin = (): void => {
    scrollAndFocusJoinTarget(joinActionsRef.current);
  };

  return (
    <div className="wall-app">
      <Header
        route={route}
        signedIn={signedIn}
        displayName={displayName}
        signingIn={signingIn}
        onSignIn={() => void handleSignIn()}
      />

      <main className="wall-main">
        {route === 'join' ? (
          <JoinPage
            code={location.inviteCode}
            me={me}
            onJoined={handleJoined}
            onReplaceCode={handleReplaceJoinCode}
            onGoToWall={handleNavigateToWall}
          />
        ) : route === 'me' ? (
          sessionStatus === 'ready' && signedIn ? (
            <>
              {me && !me.displayName && !nameSkipped ? (
                <div className="wall-column">
                  <NamePrompt
                    onSaved={handleNameSaved}
                    onSkip={() => setNameSkipped(true)}
                  />
                </div>
              ) : null}
              <MePage
                signingOut={signingOut}
                signOutError={signOutError}
                onSignOut={() => void handleSignOut()}
              />
            </>
          ) : sessionStatus === 'error' || (sessionStatus === 'loading' && meError !== null) ? (
            <div className="wall-column">
              <h1 className="page-title">My posts</h1>
              <div className="state-note state-error mt-6" role="alert">
                <p>Could not check your session. {meError}</p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => void loadSession()}
                    disabled={sessionStatus === 'loading'}
                  >
                    Try again
                  </button>
                  <a href="/#/" className="button-secondary">
                    Go to the wall
                  </a>
                </div>
              </div>
            </div>
          ) : (
            <div className="wall-column">
              <h1 className="page-title">My posts</h1>
              <div className="state-note mt-6" role="status" aria-live="polite">
                Checking your session…
              </div>
            </div>
          )
        ) : (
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
                <button type="button" className="button-primary" onClick={() => void handleSignIn()} disabled={signingIn}>
                  <KeyRound className="button-icon" aria-hidden="true" />
                  {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                </button>
                <CodeEntry id="invite-code-input" onNavigate={handleNavigateToJoin} />
                <div className="recovery-link-row">
                  <button
                    type="button"
                    className="link-button recovery-link-button"
                    onClick={() => {
                      setShowRecovery((open) => !open);
                      setSignInError(null);
                      setSignInNotice(null);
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
                    handleSignedIn(user);
                  }}
                  onCancel={() => setShowRecovery(false)}
                />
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
                  onClick={() => void loadSession()}
                  disabled={sessionStatus === 'loading'}
                >
                  Try again
                </button>
              </div>
            ) : null}

            {signedIn && me && !me.displayName && !nameSkipped ? (
              <NamePrompt onSaved={handleNameSaved} onSkip={() => setNameSkipped(true)} />
            ) : null}

            {signedIn ? <Composer onPosted={handlePromptPosted} /> : null}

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
                  onClick={() => void loadWall(true)}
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
                  onClick={() => void loadWall(false)}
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
                    onAnswerPosted={handleAnswerPosted}
                    onHidden={handleItemHidden}
                    onRequestJoin={showHero ? handleRequestJoin : undefined}
                  />
                ))
              : null}

            {feedStatus === 'ready' && nextBefore !== null ? (
              <div className="older-row">
                <button
                  type="button"
                  className="button-secondary"
                  onClick={() => void handleLoadOlder()}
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
                      onClick={() => void handleSignIn()}
                      disabled={signingIn}
                    >
                      <KeyRound className="button-icon" aria-hidden="true" />
                      {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                    </button>
                    <CodeEntry onNavigate={handleNavigateToJoin} />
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
        )}
      </main>

      <footer className="wall-footer">
        TwoTable — written by people, read by people. No likes. No algorithms. No AI.
      </footer>
    </div>
  );
}
