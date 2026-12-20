/** The Wall: one shared, reverse-chronological feed of human prompts and answers. */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getMe, getWall, onUnauthorized, signOut } from './api';
import { executeSignOut } from './utils/signOut';
import { Header, type WallRoute } from './components/Header';
import { NamePrompt } from './components/NamePrompt';
import {
  clearWelcomePending,
  isWelcomePending,
  markWelcomePending,
} from './components/welcomeState';
import type { WallAnswer, WallPrompt, WallSort, WallUser } from './types';
import { readSessionHint, shouldShowHero, writeSessionHint } from './utils/sessionHint';
import { parseLocation, type WallLocation } from './utils/location';
import { mergeNextBefore, mergeNextCursor, mergeWallPrompts } from './utils/wallMerge';
import { applyPostedAnswer, parseWallSortParam } from './utils/wallState';

const JoinPage = lazy(() =>
  import('./components/JoinPage').then((module) => ({ default: module.JoinPage })),
);
const MePage = lazy(() =>
  import('./components/MePage').then((module) => ({ default: module.MePage })),
);
const PromptPage = lazy(() =>
  import('./components/PromptPage').then((module) => ({ default: module.PromptPage })),
);
const TablePage = lazy(() =>
  import('./components/TablePage').then((module) => ({ default: module.TablePage })),
);
const WallPage = lazy(() =>
  import('./components/WallPage').then((module) => ({ default: module.WallPage })),
);

const WALL_PAGE_SIZE = 20;
const SIGN_OUT_STORAGE_KEY = 'twotable:signout';

type FeedStatus = 'loading' | 'ready' | 'error';
type SessionStatus = 'loading' | 'ready' | 'error';

function readLocation(): WallLocation {
  return parseLocation(window.location.pathname, window.location.hash);
}

function readSortFromSearch(): WallSort {
  return parseWallSortParam(new URLSearchParams(window.location.search).get('sort'));
}

function writeSortToUrl(sort: WallSort): void {
  const url = new URL(window.location.href);
  url.searchParams.set('sort', sort);
  window.history.pushState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

/** Leave /join/CODE for the wall without a reload, so the invite link is not left in the bar. */
function goToWall(): void {
  window.history.replaceState(null, '', '/');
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
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [me, setMe] = useState<WallUser | null>(null);
  const [sessionStatus, setSessionStatus] = useState<SessionStatus>('loading');
  const [meError, setMeError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [nameSkipped, setNameSkipped] = useState(false);
  const [showWelcome, setShowWelcome] = useState<boolean>(() => isWelcomePending());
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [composerExpandSignal, setComposerExpandSignal] = useState(0);
  const sessionRequestRef = useRef(0);

  const [prompts, setPrompts] = useState<WallPrompt[]>([]);
  const [sort, setSort] = useState<WallSort>(readSortFromSearch);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>('loading');
  const [wallLoaded, setWallLoaded] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [retryingWall, setRetryingWall] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const wasSignedInRef = useRef(false);
  const promptsRef = useRef<WallPrompt[]>([]);
  const hasLoadedRef = useRef(false);
  const loadedSortRef = useRef<WallSort | null>(null);
  const wallRequestIdRef = useRef(0);

  useEffect(() => {
    promptsRef.current = prompts;
  }, [prompts]);

  const loadWall = async (showLoading: boolean, targetSort: WallSort = sort): Promise<void> => {
    const requestId = ++wallRequestIdRef.current;
    if (showLoading) {
      setFeedStatus('loading');
    }
    setRetryingWall(true);
    setFeedError(null);
    setWallLoaded(true);
    setOlderError(null);

    try {
      const page = await getWall({ sort: targetSort, limit: WALL_PAGE_SIZE });
      if (requestId !== wallRequestIdRef.current) {
        return;
      }
      hasLoadedRef.current = true;
      const previous = promptsRef.current;
      if (showLoading || previous.length === 0) {
        promptsRef.current = page.prompts;
        setPrompts(page.prompts);
        setNextBefore(page.nextBefore);
        setNextCursor(page.nextCursor);
      } else {
        const merged = mergeWallPrompts(previous, page.prompts, targetSort);
        promptsRef.current = merged;
        setPrompts(merged);
        setNextBefore((previousNextBefore) =>
          mergeNextBefore(previous, page, previousNextBefore, targetSort),
        );
        setNextCursor((previousNextCursor) =>
          mergeNextCursor(previous, page, previousNextCursor, targetSort),
        );
      }
      setFeedStatus('ready');
    } catch (err) {
      if (requestId !== wallRequestIdRef.current) {
        return;
      }
      setFeedError(errorMessage(err));
      setFeedStatus(showLoading || !hasLoadedRef.current ? 'error' : 'ready');
    } finally {
      if (wallRequestIdRef.current === requestId) {
        setRetryingWall(false);
      }
    }
  };

  useEffect(() => {
    const handleChange = (): void => {
      setLocation(readLocation());
      setSort(readSortFromSearch());
    };
    window.addEventListener('hashchange', handleChange);
    window.addEventListener('popstate', handleChange);
    return () => {
      window.removeEventListener('hashchange', handleChange);
      window.removeEventListener('popstate', handleChange);
    };
  }, []);

  useEffect(() => {
    setSignInError(null);
    setSignInNotice(null);
  }, [location.route, location.inviteCode]);

  const loadSession = useCallback(async (): Promise<void> => {
    const requestId = ++sessionRequestRef.current;
    setSessionStatus('loading');

    try {
      const user = await getMe();
      if (sessionRequestRef.current !== requestId) {
        return;
      }
      wasSignedInRef.current = user.signedIn === true;
      writeSessionHint(user.signedIn === true);
      setMe(user);
      setMeError(null);
      setSessionStatus('ready');
      if (user.signedIn) {
        setSessionExpired(false);
      }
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
    return onUnauthorized(() => {
      if (wasSignedInRef.current) {
        setSessionExpired(true);
      }
    });
  }, []);

  useEffect(() => {
    let cancelled = false;

    const revalidateSession = (): void => {
      void getMe()
        .then((user) => {
          if (cancelled) {
            return;
          }
          if (user.signedIn) {
            wasSignedInRef.current = true;
            setMe(user);
            setMeError(null);
            setSessionStatus('ready');
            setSessionExpired(false);
          } else if (wasSignedInRef.current) {
            setSessionExpired(true);
          } else {
            setMe(user);
            setSessionStatus('ready');
          }
        })
        .catch(() => {
          // Ignore transient network failures during background session checks.
        });
    };

    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        revalidateSession();
      }
    };

    const handleStorage = (event: StorageEvent): void => {
      if (event.key === SIGN_OUT_STORAGE_KEY) {
        revalidateSession();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('storage', handleStorage);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  useEffect(() => {
    // Load the wall on mount and whenever the active sort mode changes.
    // Only fetch the wall feed when viewing the wall, so /prompts/:id avoids downloading the full feed.
    if (location.route !== 'wall') {
      return;
    }
    if (loadedSortRef.current === sort) {
      return;
    }
    loadedSortRef.current = sort;
    setNextBefore(null);
    setNextCursor(null);
    setLoadingOlder(false);
    void loadWall(true, sort);
  }, [location.route, sort]);

  const handleSortChange = (nextSort: WallSort): void => {
    if (nextSort === sort) {
      return;
    }
    writeSortToUrl(nextSort);
    setSort(nextSort);
  };

  const hasOlderPage = nextCursor !== null || (sort === 'newest' && nextBefore !== null);

  const handleLoadOlder = async (): Promise<void> => {
    if (!hasOlderPage || loadingOlder) {
      return;
    }

    const requestId = wallRequestIdRef.current;
    setLoadingOlder(true);
    setOlderError(null);

    try {
      const page = await getWall({
        sort,
        cursor: nextCursor,
        before: sort === 'newest' ? nextBefore : null,
        limit: WALL_PAGE_SIZE,
      });
      if (requestId !== wallRequestIdRef.current) {
        return;
      }
      setPrompts((previous) => {
        const known = new Set(previous.map((prompt) => prompt.id));
        const older = page.prompts.filter((prompt) => !known.has(prompt.id));
        return [...previous, ...older];
      });
      setNextBefore(page.nextBefore);
      setNextCursor(page.nextCursor);
    } catch (err) {
      if (requestId !== wallRequestIdRef.current) {
        return;
      }
      setOlderError(errorMessage(err));
    } finally {
      if (requestId === wallRequestIdRef.current) {
        setLoadingOlder(false);
      }
    }
  };

  useEffect(() => {
    setInvitesOpen(false);
  }, [location.route]);

  const handleDismissWelcome = (): void => {
    clearWelcomePending();
    setShowWelcome(false);
  };

  const handleInvitesLeftChange = useCallback((invitesLeft: number): void => {
    setMe((previous) =>
      previous && previous.invitesLeft !== invitesLeft
        ? { ...previous, invitesLeft }
        : previous,
    );
  }, []);

  const handlePromptPosted = (posted: WallPrompt | null): void => {
    handleDismissWelcome();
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
    handleDismissWelcome();
    if (!isUsableAnswer(answer)) {
      void loadWall(false);
      return;
    }

    const posted: WallAnswer = answer;
    setPrompts((previous) => applyPostedAnswer(previous, promptId, posted, sort));
  };

  const handleJumpToFirstAnswer = (): void => {
    const firstPrompt = prompts[0];
    if (firstPrompt) {
      const textarea = document.getElementById(
        `answer-text-${firstPrompt.id}`,
      ) as HTMLTextAreaElement | null;
      if (textarea) {
        textarea.scrollIntoView({ behavior: 'smooth', block: 'center' });
        textarea.focus({ preventScroll: true });
        return;
      }
    }
    setComposerExpandSignal((count) => count + 1);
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

  const handleMeUpdated = (user: WallUser): void => {
    sessionRequestRef.current += 1;
    setMe(user);
    setMeError(null);
    setSessionStatus('ready');
  };

  const signedIn = sessionStatus === 'ready' && me?.signedIn === true;
  const isAuthenticated = signedIn && !sessionExpired;
  const showMemberUI = signedIn || sessionExpired;
  const displayName = me && me.displayName ? me.displayName : 'Someone';
  // My posts is for members; a reader who lands there is redirected to the wall once session resolves.
  const route: WallRoute =
    location.route === 'me' && sessionStatus === 'ready' && !showMemberUI ? 'wall' : location.route;
  const showHero =
    !showMemberUI &&
    (sessionStatus === 'error' ||
      (sessionStatus === 'loading' && meError !== null) ||
      shouldShowHero(me, likelySignedIn));

  useEffect(() => {
    if (location.route === 'me' && sessionStatus === 'ready' && !showMemberUI) {
      goToWall();
      setLocation({ route: 'wall', inviteCode: null });
    }
  }, [location.route, sessionStatus, showMemberUI]);

  const navigateToWall = (): void => {
    if (window.location.pathname !== '/' || window.location.hash !== '') {
      window.history.pushState(null, '', '/');
    }
    setLocation({ route: 'wall', inviteCode: null, promptId: null, answerId: null });
    window.scrollTo(0, 0);
  };

  const navigateToPrompt = (promptId: number): void => {
    const target = `/prompts/${promptId}`;
    if (window.location.pathname !== target || window.location.hash !== '') {
      window.history.pushState(null, '', target);
    }
    setLocation({ route: 'prompt', inviteCode: null, promptId, answerId: null });
    window.scrollTo(0, 0);
  };

  const navigateToTable = (): void => {
    if (window.location.pathname !== '/table' || window.location.hash !== '') {
      window.history.pushState(null, '', '/table');
    }
    setLocation({ route: 'table', inviteCode: null });
    window.scrollTo(0, 0);
  };

  const handleSignedIn = (user: WallUser): void => {
    writeSessionHint(user.signedIn === true);
    sessionRequestRef.current += 1;
    wasSignedInRef.current = user.signedIn === true;
    setMe(user);
    setSessionExpired(false);
    setMeError(null);
    setSessionStatus('ready');
    setSignInError(null);
    setSignInNotice(null);
    setSignOutError(null);
    // Your own posts may now show as yours; merge without discarding loaded pages (if the wall is loaded).
    if (wallLoaded) {
      void loadWall(false);
    }
  };

  const handleReauth = async (): Promise<boolean> => {
    const { PasskeyCancelled, signInWithPasskey } = await import('./passkey');
    try {
      const user = await signInWithPasskey();
      handleSignedIn(user);
      return true;
    } catch (err) {
      if (err instanceof PasskeyCancelled) {
        return false;
      }
      throw err;
    }
  };

  const handleSignIn = async (): Promise<void> => {
    if (signingIn) {
      return;
    }
    setSigningIn(true);
    setSignInError(null);
    setSignInNotice(null);
    try {
      const { PASSKEY_SIGNIN_CANCELLED_NOTE, PasskeyCancelled, signInWithPasskey } = await import('./passkey');
      try {
        handleSignedIn(await signInWithPasskey());
      } catch (err) {
        if (err instanceof PasskeyCancelled) {
          setSignInNotice(PASSKEY_SIGNIN_CANCELLED_NOTE);
        } else {
          throw err;
        }
      }
    } catch (err) {
      setSignInError(errorMessage(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleJoined = (user: WallUser): void => {
    markWelcomePending();
    setShowWelcome(true);
    goToWall();
    setLocation({ route: 'wall', inviteCode: null, promptId: null, answerId: null });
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
        handleDismissWelcome();
        setInvitesOpen(false);
        writeSessionHint(outcome.user.signedIn === true);
        sessionRequestRef.current += 1;
        wasSignedInRef.current = false;
        setSessionExpired(false);
        setMe(outcome.user);
        setMeError(null);
        setSessionStatus('ready');
        try {
          window.localStorage.setItem(SIGN_OUT_STORAGE_KEY, String(Date.now()));
        } catch {
          // Ignore storage errors in restricted browsing contexts.
        }
        goToWall();
        setLocation({ route: 'wall', inviteCode: null, promptId: null, answerId: null });
      } else {
        setSignOutError(outcome.error);
      }
    } finally {
      setSigningOut(false);
    }
  };

  const invitesLeft = me?.invitesLeft ?? 0;
  const routeFallback = (
    <div className="wall-column">
      <div className="state-note" role="status" aria-live="polite">
        Loading…
      </div>
    </div>
  );

  return (
    <div className="wall-app">
      <Header
        route={route}
        signedIn={isAuthenticated}
        displayName={displayName}
        invitesLeft={invitesLeft}
        invitesOpen={invitesOpen}
        onInvitesOpenChange={setInvitesOpen}
        onInvitesLeftChange={handleInvitesLeftChange}
        signingIn={signingIn}
        onSignIn={() => void handleSignIn()}
        onNavigateWall={navigateToWall}
        onNavigateTable={navigateToTable}
      />

      <main className="wall-main">
        <Suspense fallback={routeFallback}>
          {route === 'join' ? (
            <JoinPage
              code={location.inviteCode}
              me={me}
              signInError={signInError}
              signInNotice={signInNotice}
              onClearSignInError={() => {
                setSignInError(null);
                setSignInNotice(null);
              }}
              onJoined={handleJoined}
              onReplaceCode={handleReplaceJoinCode}
              onGoToWall={handleNavigateToWall}
            />
          ) : route === 'prompt' ? (
            <>
              {signedIn && me && !me.displayName && !nameSkipped ? (
                <div className="wall-column">
                  <NamePrompt
                    onSaved={handleNameSaved}
                    onSkip={() => setNameSkipped(true)}
                    sessionExpired={sessionExpired}
                    onReauth={handleReauth}
                  />
                </div>
              ) : null}
              <PromptPage
                promptId={location.promptId ?? null}
                answerId={location.answerId ?? null}
                me={me}
                signedIn={showMemberUI}
                sessionExpired={sessionExpired}
                onReauth={handleReauth}
                signingIn={signingIn}
                signInError={signInError}
                onSignIn={() => void handleSignIn()}
                onNavigateToJoin={handleNavigateToJoin}
                onBackToWall={navigateToWall}
                onAnswerPosted={handleAnswerPosted}
              />
            </>
          ) : route === 'me' ? (
            sessionStatus === 'ready' && showMemberUI ? (
              <>
                {me && !me.displayName && !nameSkipped ? (
                  <div className="wall-column">
                    <NamePrompt
                      onSaved={handleNameSaved}
                      onSkip={() => setNameSkipped(true)}
                      sessionExpired={sessionExpired}
                      onReauth={handleReauth}
                    />
                  </div>
                ) : null}
                <MePage
                  displayName={me?.displayName ?? null}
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
          ) : route === 'table' ? (
            sessionStatus === 'ready' ? (
              <TablePage
                me={me}
                signedIn={isAuthenticated}
                sessionExpired={sessionExpired}
                onReauth={handleReauth}
                signingIn={signingIn}
                signInError={signInError}
                onSignIn={() => void handleSignIn()}
                onMeUpdated={handleMeUpdated}
              />
            ) : sessionStatus === 'error' || (sessionStatus === 'loading' && meError !== null) ? (
              <div className="wall-column">
                <h1 className="page-title">Table for two</h1>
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
                <h1 className="page-title">Table for two</h1>
                <div className="state-note mt-6" role="status" aria-live="polite">
                  Checking your session…
                </div>
              </div>
            )
          ) : (
            <WallPage
              me={me}
              meError={meError}
              sessionLoading={sessionStatus === 'loading'}
              signedIn={signedIn}
              showMemberUI={showMemberUI}
              showHero={showHero}
              displayName={displayName}
              invitesLeft={invitesLeft}
              nameSkipped={nameSkipped}
              showWelcome={showWelcome}
              composerExpandSignal={composerExpandSignal}
              sessionExpired={sessionExpired}
              signingIn={signingIn}
              signInNotice={signInNotice}
              signInError={signInError}
              prompts={prompts}
              sort={sort}
              feedStatus={feedStatus}
              feedError={feedError}
              retryingWall={retryingWall}
              hasOlderPage={hasOlderPage}
              loadingOlder={loadingOlder}
              olderError={olderError}
              onSignIn={() => void handleSignIn()}
              onSignedIn={handleSignedIn}
              onClearSignInError={() => {
                setSignInError(null);
                setSignInNotice(null);
              }}
              onNavigateToJoin={handleNavigateToJoin}
              onRetrySession={() => void loadSession()}
              onNameSaved={handleNameSaved}
              onSkipName={() => setNameSkipped(true)}
              onReauth={handleReauth}
              onJumpToFirstAnswer={handleJumpToFirstAnswer}
              onShareInvite={() => setInvitesOpen(true)}
              onDismissWelcome={handleDismissWelcome}
              onPromptPosted={handlePromptPosted}
              onSortChange={handleSortChange}
              onRetryWall={(showLoading) => void loadWall(showLoading)}
              onOpenPrompt={navigateToPrompt}
              onAnswerPosted={handleAnswerPosted}
              onItemHidden={handleItemHidden}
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
