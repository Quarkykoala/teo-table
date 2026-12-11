/** The Wall: one shared, reverse-chronological feed of human prompts and answers. */

import { useEffect, useRef, useState } from 'react';
import { errorMessage, getMe, getWall, signOut } from './api';
import { executeSignOut } from './utils/signOut';
import { CodeEntry } from './components/CodeEntry';
import { Composer } from './components/Composer';
import { Header, type WallRoute } from './components/Header';
import { JoinPage } from './components/JoinPage';
import { MePage } from './components/MePage';
import { NamePrompt } from './components/NamePrompt';
import { PromptCard } from './components/PromptCard';
import { SignupPage } from './components/SignupPage';
import { SketchHero } from './components/SketchHero';
import { KeyRound } from 'lucide-react';
import { PasskeyCancelled, signInWithPasskey } from './passkey';
import type { WallAnswer, WallPrompt, WallUser } from './types';

const WALL_PAGE_SIZE = 20;

type FeedStatus = 'loading' | 'ready' | 'error';

interface Location {
  route: WallRoute;
  /** The invite code on /join/CODE. */
  inviteCode: string | null;
}

function readLocation(): Location {
  const join = /^\/join\/([^/]+)\/?$/.exec(window.location.pathname);
  if (join) {
    return { route: 'join', inviteCode: decodeURIComponent(join[1]) };
  }
  if (/^\/signup\/?$/.test(window.location.pathname)) {
    return { route: 'signup', inviteCode: null };
  }
  const path = window.location.hash.replace(/^#/, '').replace(/\/+$/, '');
  return { route: path === '/me' ? 'me' : 'wall', inviteCode: null };
}

/** Leave /join/CODE or /signup for the wall without a reload. */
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
  const [location, setLocation] = useState<Location>(readLocation);
  const [signingIn, setSigningIn] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [showCodeEntry, setShowCodeEntry] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [me, setMe] = useState<WallUser | null>(null);
  const [meError, setMeError] = useState<string | null>(null);
  const [nameSkipped, setNameSkipped] = useState(false);

  const [prompts, setPrompts] = useState<WallPrompt[]>([]);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('loading');
  const [feedError, setFeedError] = useState<string | null>(null);
  const [retryingWall, setRetryingWall] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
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

  useEffect(() => {
    let cancelled = false;
    getMe()
      .then((user) => {
        if (!cancelled) {
          setMe(user);
          setMeError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setMeError(errorMessage(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
    setMe(user);
    setNameSkipped(true);
    // Your own posts now carry the new name, so pick that up in the feed.
    void loadWall(false);
  };

  const signedIn = me?.signedIn === true;
  const displayName = me && me.displayName ? me.displayName : 'Someone';
  // My posts is for members; a reader who lands there sees the wall.
  const route: WallRoute = location.route === 'me' && me !== null && !signedIn ? 'wall' : location.route;

  const handleSignedIn = (user: WallUser): void => {
    setMe(user);
    setMeError(null);
    setSignInError(null);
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
    if (location.route !== 'wall') {
      goToWall();
      setLocation({ route: 'wall', inviteCode: null });
    }
    try {
      handleSignedIn(await signInWithPasskey());
    } catch (err) {
      setSignInError(err instanceof PasskeyCancelled ? null : errorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const goToSignup = (): void => {
    window.history.pushState(null, '', '/signup');
    setLocation({ route: 'signup', inviteCode: null });
    window.scrollTo(0, 0);
  };

  const handleJoined = (user: WallUser): void => {
    goToWall();
    setLocation({ route: 'wall', inviteCode: null });
    handleSignedIn(user);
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
        setMe(outcome.user);
        goToWall();
        setLocation({ route: 'wall', inviteCode: null });
      } else {
        setSignOutError(outcome.error);
      }
    } finally {
      setSigningOut(false);
    }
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
        {route === 'join' && location.inviteCode ? (
          <JoinPage code={location.inviteCode} me={me} onJoined={handleJoined} />
        ) : route === 'signup' ? (
          <SignupPage me={me} onJoined={handleJoined} />
        ) : route === 'me' ? (
          <>
            {signedIn && me && !me.displayName && !nameSkipped ? (
              <div className="wall-column">
                <NamePrompt
                  onSaved={handleNameSaved}
                  onSkip={() => setNameSkipped(true)}
                />
              </div>
            ) : null}
            <MePage
              trustTier={me?.trustTier}
              signingOut={signingOut}
              signOutError={signOutError}
              onSignOut={() => void handleSignOut()}
            />
          </>
        ) : (
          <>
          {me !== null && !signedIn ? (
            <SketchHero labelledBy="reader-heading">
              <p className="wall-kicker animate-editorial-up stagger-1">Written by people. Read by people.</p>
              <h1 className="wall-headline animate-editorial-up stagger-2" id="reader-heading">
                Ask the table something—<em>and hear real people answer.</em>
              </h1>
              <p className="wall-lede animate-editorial-up stagger-3">
                Anyone can read the wall. Verify your email and create a passkey to ask questions
                and answer in your own words.
              </p>
              <div className="sketch-hero-actions animate-editorial-up stagger-4">
                <button type="button" className="button-primary" onClick={goToSignup}>
                  Join TwoTable
                </button>
                <button type="button" className="button-secondary" onClick={() => void handleSignIn()} disabled={signingIn}>
                  <KeyRound className="button-icon" aria-hidden="true" />
                  {signingIn ? 'Waiting for your passkey…' : 'Sign in with passkey'}
                </button>
                {signInError ? (
                  <p className="form-error" role="alert">
                    {signInError}
                  </p>
                ) : null}
              </div>
              <p className="hero-invite-prompt animate-editorial-up stagger-4">
                Have an invite code?{' '}
                <button
                  type="button"
                  className="hero-inline-link"
                  aria-expanded={showCodeEntry}
                  onClick={() => setShowCodeEntry((open) => !open)}
                >
                  Redeem it here
                </button>
              </p>
              {showCodeEntry ? (
                <div className="hero-code-entry">
                  <CodeEntry />
                </div>
              ) : null}
            </SketchHero>
          ) : null}
          <div className="wall-column">
            {signedIn || me === null ? (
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
              <p className="notice" role="alert">
                Could not load your name: {meError}
              </p>
            ) : null}

            {signedIn && me && !me.displayName && !nameSkipped ? (
              <NamePrompt onSaved={handleNameSaved} onSkip={() => setNameSkipped(true)} />
            ) : null}

            {signedIn && me?.trustTier === 'probationary' ? (
              <section className="box probation-notice" aria-label="New account status">
                <div className="box-body">
                  <p className="help-text">
                    Welcome to TwoTable. You can answer up to 5 prompts a day right away—asking new
                    questions and sharing member invites unlock once your account settles in.
                  </p>
                </div>
              </section>
            ) : signedIn ? (
              <Composer onPosted={handlePromptPosted} />
            ) : null}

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
