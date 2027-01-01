/** The Wall: one shared, reverse-chronological feed of human prompts and answers. */

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, getMe, getWall, onUnauthorized, signOut } from './api';
import { executeSignOut } from './utils/signOut';
import { AgreementCard } from './components/AgreementCard';
import { CodeEntry } from './components/CodeEntry';
import { Composer } from './components/Composer';
import { Header, type WallRoute } from './components/Header';
import { JoinPage } from './components/JoinPage';
import { LegalPage } from './components/LegalPage';
import { MePage } from './components/MePage';
import { NamePrompt } from './components/NamePrompt';
import { PromptCard } from './components/PromptCard';
import { PromptPage } from './components/PromptPage';
import { RecoveryFlow } from './components/RecoveryFlow';
import { SketchHero } from './components/SketchHero';
import { TablePage } from './components/TablePage';
import { Suggestions } from './components/Suggestions';
import { WelcomeStrip } from './components/WelcomeStrip';
import { INTRO } from './intro';
import {
  clearWelcomePending,
  isWelcomePending,
  markWelcomePending,
} from './components/welcomeState';
import { WaitlistForm } from './components/WaitlistForm';
import { KeyRound } from 'lucide-react';
import { PASSKEY_SIGNIN_CANCELLED_NOTE, PasskeyCancelled, signInWithPasskey } from './passkey';
import type { WallAnswer, WallPage, WallPrompt, WallSort, WallUser } from './types';
import { scrollAndFocusJoinTarget } from './utils/focusJoin';
import { readSessionHint, shouldShowHero, writeSessionHint } from './utils/sessionHint';
import { parseLocation, type WallLocation } from './utils/location';
import { mergeNextBefore, mergeNextCursor, mergeWallPrompts } from './utils/wallMerge';
import { applyPostedAnswer, parseWallSortParam } from './utils/wallState';

// The map's word list is only downloaded by people who open these pages.
const LoveMapPage = lazy(() => import('./components/LoveMapPage'));
const OverlapPage = lazy(() => import('./components/OverlapPage'));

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
  const [showRecovery, setShowRecovery] = useState(false);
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
  const [daily, setDaily] = useState<WallPage['daily']>();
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
  const joinActionsRef = useRef<HTMLDivElement>(null);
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
      setDaily(page.daily);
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

  // Merge the new day into the current feed so older threads and open composers stay mounted.
  useEffect(() => {
    if (location.route !== 'wall' || !daily || loadingOlder) return;
    const timer = window.setTimeout(() => void loadWall(false, sort), Math.max(1000, daily.refreshAt - Date.now() + 1000));
    return () => window.clearTimeout(timer);
  }, [daily, location.route, sort, loadingOlder]);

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
    const promptId = daily?.promptId ?? prompts[0]?.id;
    if (promptId) {
      const textarea = document.getElementById(
        `answer-text-${promptId}`,
      ) as HTMLTextAreaElement | null;
      if (textarea) {
        textarea.scrollIntoView({ behavior: 'smooth', block: 'center' });
        textarea.focus({ preventScroll: true });
        return;
      }
      // Today's question may be on a later page of a busy Wall.
      navigateToPrompt(promptId);
      return;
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

  const navigateToMap = (): void => {
    if (showWelcome) handleDismissWelcome();
    if (window.location.pathname !== '/map' || window.location.hash !== '') {
      window.history.pushState(null, '', '/map');
    }
    setLocation({ route: 'map', inviteCode: null });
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

  const finishSignedOut = (user: WallUser): void => {
    handleDismissWelcome();
    setInvitesOpen(false);
    writeSessionHint(user.signedIn === true);
    sessionRequestRef.current += 1;
    wasSignedInRef.current = false;
    setSessionExpired(false);
    setMe(user);
    setMeError(null);
    setSessionStatus('ready');
    try {
      window.localStorage.setItem(SIGN_OUT_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
    goToWall();
    setLocation({ route: 'wall', inviteCode: null, promptId: null, answerId: null });
  };

  const handleAccountDeleted = (): void => {
    finishSignedOut({ signedIn: false, displayName: null, invitesLeft: 0 });
    // Their posts are gone; don't keep showing the copy this page already loaded.
    void loadWall(true);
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
        finishSignedOut(outcome.user);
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
  const invitesLeft = me?.invitesLeft ?? 0;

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
        onNavigateMap={navigateToMap}
      />

      <main className="wall-main">
        {isAuthenticated && me?.needsAgreement && route !== 'join' && route !== 'overlap' && route !== 'privacy' && route !== 'terms' ? (
          <div className="wall-column agreement-column">
            <AgreementCard onAgreed={handleMeUpdated} />
          </div>
        ) : null}
        {route === 'privacy' || route === 'terms' ? (
          <LegalPage page={route} />
        ) : route === 'overlap' ? (
          <Suspense fallback={<div className="state-note" role="status">Opening the map…</div>}>
            <OverlapPage token={location.mapToken ?? ''} signedIn={isAuthenticated} onNavigateMap={navigateToMap} />
          </Suspense>
        ) : route === 'map' ? (
          <Suspense fallback={<div className="state-note" role="status">Opening your map…</div>}>
            <LoveMapPage
              key={me?.needsAgreement ? 'reading' : 'member'}
              me={me}
              checking={sessionStatus === 'loading'}
              signedIn={isAuthenticated}
              signingIn={signingIn}
              signInError={signInError ?? meError}
              onSignIn={() => void handleSignIn()}
              onMeUpdated={handleMeUpdated}
              onNavigateTable={navigateToTable}
            />
          </Suspense>
        ) : route === 'join' ? (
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
                onAccountDeleted={handleAccountDeleted}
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
          <>
          {showHero ? (
            <SketchHero labelledBy="reader-heading">
              <p className="wall-kicker animate-editorial-up stagger-1">Written by people. Read by people.</p>
              <h1 className="wall-headline animate-editorial-up stagger-2" id="reader-heading">
                Who else takes <em>the long way home?</em>
              </h1>
              <p className="wall-lede animate-editorial-up stagger-3">
                {INTRO}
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
          <div className={signedIn ? 'wall-column is-signed-in' : 'wall-column'}>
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

            {showMemberUI && me && !me.displayName && !nameSkipped ? (
              <NamePrompt
                onSaved={handleNameSaved}
                onSkip={() => setNameSkipped(true)}
                sessionExpired={sessionExpired}
                onReauth={handleReauth}
              />
            ) : null}

            {signedIn && showWelcome ? (
              <WelcomeStrip
                displayName={displayName}
                onMakeMap={navigateToMap}
                hasDailyPrompt={Boolean(daily?.promptId)}
                hasPrompts={prompts.length > 0}
                onAnswerQuestion={handleJumpToFirstAnswer}
                onDismiss={handleDismissWelcome}
              />
            ) : null}

            {showMemberUI ? (
              <Composer
                onPosted={handlePromptPosted}
                sessionExpired={sessionExpired}
                onReauth={handleReauth}
                expandSignal={composerExpandSignal}
              />
            ) : null}

            {showMemberUI && me?.suggestions && !me.needsAgreement ? (
              <Suggestions onOpenPrompt={navigateToPrompt} onOpenMap={navigateToMap} />
            ) : null}

            <div className="wall-sort-bar">
              <div className="wall-sort-tabs" role="tablist" aria-label="Sort prompts">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sort === 'activity'}
                  className={sort === 'activity' ? 'wall-sort-tab is-active' : 'wall-sort-tab'}
                  onClick={() => handleSortChange('activity')}
                >
                  Recent activity
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sort === 'newest'}
                  className={sort === 'newest' ? 'wall-sort-tab is-active' : 'wall-sort-tab'}
                  onClick={() => handleSortChange('newest')}
                >
                  Newest prompts
                </button>
              </div>
              <p className="wall-sort-caption">
                {sort === 'activity' ? 'Ordered by latest human answer' : 'Ordered by newest prompt'}
                {daily?.promptId && daily.promptId !== prompts[0]?.id ? (
                  <> · <a className="daily-prompt-link" href={`/prompts/${daily.promptId}`}>Today’s prompt</a></>
                ) : null}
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
                    today={prompt.id === daily?.promptId}
                    signedIn={showMemberUI}
                    sessionExpired={sessionExpired}
                    onReauth={handleReauth}
                    onOpenPrompt={navigateToPrompt}
                    onAnswerPosted={handleAnswerPosted}
                    onHidden={handleItemHidden}
                    onRequestJoin={showHero ? handleRequestJoin : undefined}
                  />
                ))
              : null}

            {feedStatus === 'ready' && hasOlderPage ? (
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
        TwoTable — written by people, never by AI. No likes.
        <nav className="wall-footer-links" aria-label="Legal">
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
        </nav>
      </footer>
    </div>
  );
}
