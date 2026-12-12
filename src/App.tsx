/** The Wall: one shared, reverse-chronological feed of human prompts and answers. */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getMe, getWall, signOut } from './api';
import { executeSignOut } from './utils/signOut';
import { Header, type WallRoute } from './components/Header';
import type { FeedStatus } from './components/WallPage';
import type { WallAnswer, WallPrompt, WallUser } from './types';
import { readSessionHint, shouldShowHero, writeSessionHint } from './utils/sessionHint';
import { parseLocation, type WallLocation } from './utils/location';

const JoinPage = lazy(() => import('./components/JoinPage').then((m) => ({ default: m.JoinPage })));
const MePage = lazy(() => import('./components/MePage').then((m) => ({ default: m.MePage })));
const WallPage = lazy(() => import('./components/WallPage').then((m) => ({ default: m.WallPage })));

const WALL_PAGE_SIZE = 20;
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
  const wallRequestedRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const wallRequestSeqRef = useRef(0);

  const loadWall = async (showLoading: boolean): Promise<void> => {
    wallRequestedRef.current = true;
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
    void loadSession();
    return () => {
      sessionRequestRef.current += 1;
    };
  }, [loadSession]);

  useEffect(() => {
    // Only fetch the wall when the resolved route is 'wall'; later refreshes go through handlers.
    if (route === 'wall' && !wallRequestedRef.current) {
      void loadWall(true);
    }
  }, [route]);

  useEffect(() => {
    if (location.route === 'me' && sessionStatus === 'ready' && !signedIn) {
      goToWall();
      setLocation({ route: 'wall', inviteCode: null });
    }
  }, [location.route, sessionStatus, signedIn]);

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
    // Your own posts now carry the new name, so pick that up in the feed if it has been loaded.
    if (wallRequestedRef.current) {
      void loadWall(false);
    }
  };

  const handleSignedIn = (user: WallUser): void => {
    writeSessionHint(user.signedIn === true);
    sessionRequestRef.current += 1;
    setMe(user);
    setMeError(null);
    setSessionStatus('ready');
    setSignInError(null);
    setSignInNotice(null);
    setSignOutError(null);
    // Your own posts may now show as yours; load initially if not yet fetched, otherwise refresh.
    void loadWall(!wallRequestedRef.current);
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
      const { PASSKEY_SIGNIN_CANCELLED_NOTE, PasskeyCancelled, signInWithPasskey } = await import('./passkey');
      try {
        handleSignedIn(await signInWithPasskey());
      } catch (err) {
        if (err instanceof PasskeyCancelled) {
          setSignInNotice(PASSKEY_SIGNIN_CANCELLED_NOTE);
        } else {
          setSignInError(errorMessage(err));
        }
      }
    } catch (err) {
      setSignInError(errorMessage(err));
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
        <Suspense fallback={<div style={{ minHeight: '100vh' }} aria-hidden="true" />}>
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
              <MePage
                showNamePrompt={Boolean(me && !me.displayName && !nameSkipped)}
                signingOut={signingOut}
                signOutError={signOutError}
                onNameSaved={handleNameSaved}
                onSkipName={() => setNameSkipped(true)}
                onSignOut={() => void handleSignOut()}
              />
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
            <WallPage
              me={me}
              meError={meError}
              sessionStatus={sessionStatus}
              showHero={showHero}
              signedIn={signedIn}
              signingIn={signingIn}
              signInError={signInError}
              signInNotice={signInNotice}
              showRecovery={showRecovery}
              nameSkipped={nameSkipped}
              prompts={prompts}
              nextBefore={nextBefore}
              feedStatus={feedStatus}
              feedError={feedError}
              retryingWall={retryingWall}
              loadingOlder={loadingOlder}
              olderError={olderError}
              onSignIn={() => void handleSignIn()}
              onNavigateToJoin={handleNavigateToJoin}
              onToggleRecovery={() => {
                setShowRecovery((open) => !open);
                setSignInError(null);
                setSignInNotice(null);
              }}
              onRecovered={(user) => {
                setShowRecovery(false);
                handleSignedIn(user);
              }}
              onCancelRecovery={() => setShowRecovery(false)}
              onRetrySession={() => void loadSession()}
              onNameSaved={handleNameSaved}
              onSkipName={() => setNameSkipped(true)}
              onPromptPosted={handlePromptPosted}
              onAnswerPosted={handleAnswerPosted}
              onItemHidden={handleItemHidden}
              onRetryWall={() => void loadWall(true)}
              onRetryRefresh={() => void loadWall(false)}
              onLoadOlder={() => void handleLoadOlder()}
            />
          )}
        </Suspense>
      </main>

      <footer className="wall-footer">
        TwoTable — written by people, read by people. No likes. No algorithms. No AI.
      </footer>
    </div>
  );
}
