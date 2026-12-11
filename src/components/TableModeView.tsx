import { useEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shuffle,
  SkipForward,
  Sparkles,
  X,
} from 'lucide-react';
import { DateCard, DateSession } from '../types';
import {
  countConversationPrompts,
  getBuiltInFollowUp,
  getPromptNumberAtIndex,
  PILLAR_LABELS,
  STAGE_META,
} from '../utils/blueprint';
import { usePrefersReducedMotion } from '../usePrefersReducedMotion';

interface TableModeViewProps {
  session: DateSession;
  cards: DateCard[];
  initialIndex?: number;
  aiEnabled: boolean;
  canSwapCard?: boolean;
  onSwapCard?: (index: number) => void;
  onIndexChange: (index: number) => void;
  onRecordCardShown: (cardId: string) => void;
  onToggleBookmark: (cardId: string) => void;
  onSkipCard: (cardId: string) => void;
  onSelectScenarioOption: (cardId: string, optionId: string) => void;
  onFinishSession: () => void;
  onExitToHome: () => void;
}

const PAUSE_DURATION_MS = 10 * 60 * 1000; // 10 minutes

function playSoftChime() {
  try {
    const audioWindow = window as {
      AudioContext?: typeof AudioContext;
      webkitAudioContext?: typeof AudioContext;
    };
    const AudioCtx = audioWindow.AudioContext ?? audioWindow.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 1.4);
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}

export function TableModeView({
  session,
  cards,
  initialIndex = 0,
  aiEnabled,
  canSwapCard = false,
  onSwapCard,
  onIndexChange,
  onRecordCardShown,
  onToggleBookmark,
  onSkipCard,
  onSelectScenarioOption,
  onFinishSession,
  onExitToHome,
}: TableModeViewProps) {
  const safeStart = Math.max(0, Math.min(cards.length - 1, initialIndex));
  const [currentIndex, setCurrentIndex] = useState(safeStart);
  const [cardDirection, setCardDirection] = useState(1);
  const reduceMotion = usePrefersReducedMotion();
  const [deeperPrompt, setDeeperPrompt] = useState<{
    text: string;
    source: 'gemini' | 'local';
  } | null>(null);
  const [deeperError, setDeeperError] = useState<string | null>(null);
  const [isLoadingDeeper, setIsLoadingDeeper] = useState(false);
  const [stancePanelOpen, setStancePanelOpen] = useState(false);

  // Timestamp-accurate 10-minute pause timer state (survives backgrounding)
  const [remainingMs, setRemainingMs] = useState(PAUSE_DURATION_MS);
  const [timerEndAtMs, setTimerEndAtMs] = useState<number | null>(null);
  const chimePlayedRef = useRef(false);

  const currentCard = cards[currentIndex];
  const totalSlots = cards.length;
  const totalPrompts = countConversationPrompts(cards);
  const promptNumber = getPromptNumberAtIndex(cards, currentIndex);
  const isBookmarked = currentCard ? session.bookmarkedCardIds.includes(currentCard.id) : false;
  const selectedOptionId = currentCard ? session.userScenarioChoices[currentCard.id] : undefined;
  const timerRunning = timerEndAtMs !== null;

  useEffect(() => {
    onIndexChange(currentIndex);
  }, [currentIndex]);

  useEffect(() => {
    if (currentCard) {
      onRecordCardShown(currentCard.id);
    }
    setDeeperPrompt(null);
    setDeeperError(null);
    setStancePanelOpen(false);
    setTimerEndAtMs(null);
    setRemainingMs(PAUSE_DURATION_MS);
    chimePlayedRef.current = false;
  }, [currentIndex, currentCard?.id]);

  // Elapsed-timestamp countdown synced with visibilitychange
  useEffect(() => {
    if (!timerEndAtMs) return;

    const syncTimer = () => {
      const left = Math.max(0, timerEndAtMs - Date.now());
      setRemainingMs(left);
      if (left === 0) {
        setTimerEndAtMs(null);
        if (!chimePlayedRef.current) {
          chimePlayedRef.current = true;
          playSoftChime();
        }
      }
    };

    syncTimer();
    const interval = window.setInterval(syncTimer, 250);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTimer();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [timerEndAtMs]);

  // Keyboard navigation (Left / Right arrows when not inside interactive controls)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft' && currentIndex > 0) {
        setCardDirection(-1);
        setCurrentIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === 'ArrowRight' && currentIndex + 1 < totalSlots) {
        setCardDirection(1);
        setCurrentIndex((prev) => Math.min(totalSlots - 1, prev + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIndex, totalSlots]);

  if (!currentCard) {
    return null;
  }

  const stageLabel =
    session.stage === 'movie'
      ? `Watch & Talk · ${session.movieTitle || 'Film Night'}`
      : STAGE_META[session.stage].title;

  const progressPercent = Math.round(((currentIndex + 1) / totalSlots) * 100);
  const isPauseCard = currentCard.type === 'pause';

  const goPrevious = () => {
    if (currentIndex > 0) {
      setCardDirection(-1);
      setCurrentIndex((prev) => prev - 1);
    }
  };

  const goNext = () => {
    if (currentIndex + 1 >= totalSlots) {
      onFinishSession();
    } else {
      setCardDirection(1);
      setCurrentIndex((prev) => prev + 1);
    }
  };

  const handleSkip = () => {
    if (!isPauseCard) {
      onSkipCard(currentCard.id);
    }
    goNext();
  };

  const handleToggleTimer = () => {
    if (timerRunning) {
      setRemainingMs(Math.max(0, timerEndAtMs - Date.now()));
      setTimerEndAtMs(null);
    } else {
      const base = remainingMs <= 0 ? PAUSE_DURATION_MS : remainingMs;
      chimePlayedRef.current = false;
      setRemainingMs(base);
      setTimerEndAtMs(Date.now() + base);
    }
  };

  const handleResetTimer = () => {
    setTimerEndAtMs(null);
    setRemainingMs(PAUSE_DURATION_MS);
    chimePlayedRef.current = false;
  };

  const handleUseBuiltInDeeper = () => {
    setDeeperError(null);
    setDeeperPrompt({
      text: getBuiltInFollowUp(currentCard.pillar, currentCard.id),
      source: 'local',
    });
  };

  const handleGoDeeper = async () => {
    if (!aiEnabled) {
      handleUseBuiltInDeeper();
      return;
    }

    setIsLoadingDeeper(true);
    setDeeperError(null);
    try {
      const res = await fetch('/api/gemini/go-deeper', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cardText: currentCard.text,
          pillar: currentCard.pillar,
          stage: session.stage,
        }),
      });
      const data = (await res.json()) as { followUp?: string; error?: string };
      if (!res.ok || !data.followUp) {
        setDeeperError(data.error || 'Could not generate a Gemini follow-up right now.');
        return;
      }
      setDeeperPrompt({ text: data.followUp, source: 'gemini' });
    } catch {
      setDeeperError('Network error reaching Gemini. You can retry or use a built-in prompt.');
    } finally {
      setIsLoadingDeeper(false);
    }
  };

  const secondsLeft = Math.ceil(remainingMs / 1000);
  const formatTimer = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const timerFraction = remainingMs / PAUSE_DURATION_MS;
  const ringCircumference = 2 * Math.PI * 22;

  return (
    <div className="min-h-dvh overflow-x-clip bg-paper-deep px-4 pt-4 pb-9 text-ink sm:px-6 sm:pt-10">
      <header className="mx-auto w-full max-w-2xl">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="wordmark py-1">TwoTable</span>
          <div className="flex flex-wrap items-center gap-x-1 sm:gap-x-2">
            <button
              type="button"
              onClick={onExitToHome}
              className="button button-quiet px-1.5 sm:px-2"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              <span>Save &amp; exit</span>
            </button>
            <button
              type="button"
              onClick={onFinishSession}
              className="button button-quiet px-1.5 sm:px-2"
            >
              <X className="size-3.5" aria-hidden="true" />
              <span>End session</span>
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
          <span aria-live="polite" className="font-semibold text-ink tabular-nums">
            {isPauseCard ? 'A pause' : `Prompt ${promptNumber} of ${totalPrompts}`}
          </span>
          <span className="min-w-0 break-words text-ink-muted">{stageLabel}</span>
        </div>

        <div
          className="mt-2.5 h-0.5 w-full overflow-hidden bg-paper-edge/75"
          role="progressbar"
          aria-label="Session progress"
          aria-valuenow={currentIndex + 1}
          aria-valuemin={1}
          aria-valuemax={totalSlots}
        >
          <div
            className="h-full bg-accent-strong transition-[width] duration-500 ease-out"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl py-6 sm:py-9">
        <div className="[perspective:900px]">
          <m.article
            key={currentCard.id}
            initial={reduceMotion ? false : { x: cardDirection * 64, y: 34, rotate: cardDirection * 5.5, rotateX: -11, opacity: 0.3, scale: 0.94 }}
            animate={{ x: 0, y: 0, rotate: 0, rotateX: 0, opacity: 1, scale: 1 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.58, ease: [0.22, 1, 0.36, 1] }}
            className={`paper-card prompt-card flex min-h-[clamp(20rem,53dvh,32rem)] flex-col justify-center px-6 py-7 sm:px-10 sm:py-10 ${
              isPauseCard ? 'bg-paper-soft' : ''
            }`}
          >
            <div>
              <p className="ink-note">
                {isPauseCard ? 'Phone-down pause' : PILLAR_LABELS[currentCard.pillar]}
              </p>
              <h1
                className="mt-3.5 max-w-[28ch] text-[clamp(2.3rem,6.2vw,3.55rem)] leading-[1.02] font-normal tracking-[-0.018em]"
              >
                {currentCard.text}
              </h1>

              {currentCard.subtext && (
                <p className="mt-4 max-w-[54ch] text-base leading-relaxed text-ink-muted">
                  {currentCard.subtext}
                </p>
              )}
              {!isPauseCard && !currentCard.subtext && currentIndex === 0 && (
                <p className="mt-4 text-base leading-relaxed text-ink-muted">
                  Take turns answering. Either of you can skip a prompt.
                </p>
              )}

              {/* Discreet, Optional Private Scenario Stance Drawer */}
              {currentCard.type === 'scenario' && currentCard.options && (
                <div className="mt-6 border-t border-hairline pt-3">
                  <button
                    type="button"
                    onClick={() => setStancePanelOpen((open) => !open)}
                    aria-expanded={stancePanelOpen}
                    className="button button-quiet w-full justify-between px-3 text-left"
                  >
                    <span className="flex items-center gap-2">
                      <Lock className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                      <span>
                        {selectedOptionId
                          ? 'Private choice saved'
                          : 'Record a private choice (optional)'}
                      </span>
                    </span>
                    {stancePanelOpen ? (
                      <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                  </button>

                  {stancePanelOpen && (
                    <div className="mt-3 space-y-2 animate-card-deal">
                      <p className="text-sm leading-relaxed text-ink-muted">
                        Choose what feels right for you. Your answer goes into your own Blueprint,
                        and you can change it later.
                      </p>
                      {currentCard.options.map((option) => {
                        const isChosen = selectedOptionId === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => onSelectScenarioOption(currentCard.id, option.id)}
                            aria-pressed={isChosen}
                            className={`flex w-full min-h-[50px] items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left text-sm leading-relaxed transition-colors ${
                              isChosen
                                ? 'border-accent bg-accent-soft font-semibold text-accent-strong'
                                : 'border-hairline bg-paper text-ink hover:border-accent'
                            }`}
                          >
                            <span>{option.label}</span>
                            {isChosen && (
                              <Check
                                className="h-4 w-4 shrink-0 text-accent-strong"
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        );
                      })}
                      {selectedOptionId && (
                        <p className="pt-1 text-xs text-accent font-medium">
                          Saved privately to your Dating Blueprint.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Pause & Connect Timestamp-Accurate 10-Minute Timer */}
              {isPauseCard && (
                <div className="mt-8 rounded-lg border border-paper-edge bg-paper-card p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-center gap-3.5">
                      <svg
                        width="52"
                        height="52"
                        viewBox="0 0 52 52"
                        aria-hidden="true"
                        className="-rotate-90 shrink-0"
                      >
                        <circle
                          cx="26"
                          cy="26"
                          r="22"
                          fill="none"
                          stroke="var(--color-hairline)"
                          strokeWidth="3"
                        />
                        <circle
                          cx="26"
                          cy="26"
                          r="22"
                          fill="none"
                          stroke="var(--color-accent-strong)"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringCircumference * (1 - timerFraction)}
                          className="transition-all duration-300"
                        />
                      </svg>
                      <div>
                        <div className="text-xs text-ink-muted">Optional 10-minute timer</div>
                        <div
                          role="timer"
                          aria-live="off"
                          className="mt-0.5 font-mono text-3xl font-medium tabular-nums text-ink"
                        >
                          {formatTimer(secondsLeft)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleToggleTimer}
                        className="button button-secondary whitespace-nowrap"
                      >
                        {timerRunning ? (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {remainingMs === PAUSE_DURATION_MS ? 'Start 10m' : 'Resume'}
                            </span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleResetTimer}
                        aria-label="Reset 10-minute timer"
                        className="button button-quiet size-11 px-0"
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Go Deeper Follow-Up (Gemini or Explicit Offline Fallback) */}
              {deeperPrompt && (
                <div className="mt-6 animate-card-deal rounded-2xl border border-hairline bg-paper p-5">
                  <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                    <span className="text-accent-strong">Go Deeper Follow-Up</span>
                    <span className="text-ink-muted font-normal">
                      {deeperPrompt.source === 'gemini'
                        ? 'Generated by Gemini'
                        : 'Built-in prompt (no AI)'}
                    </span>
                  </div>
                  <p className="mt-1.5 font-serif text-lg text-ink leading-snug">
                    {deeperPrompt.text}
                  </p>
                </div>
              )}

              {deeperError && (
                <div
                  role="alert"
                  className="mt-5 rounded-xl bg-danger/10 px-4 py-3 text-xs text-danger-strong space-y-2"
                >
                  <p>{deeperError}</p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleGoDeeper}
                      disabled={isLoadingDeeper}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-paper-card border border-hairline px-3 py-1.5 font-semibold text-ink hover:bg-paper"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      <span>Retry Gemini</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleUseBuiltInDeeper}
                      className="inline-flex min-h-[36px] items-center rounded-lg bg-ink px-3 py-1.5 font-semibold text-paper hover:bg-ink-hover"
                    >
                      Use Built-in Follow-Up
                    </button>
                  </div>
                </div>
              )}
            </div>
          </m.article>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-2xl space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={goPrevious}
            disabled={currentIndex === 0}
            aria-label="Previous card"
            className="button button-secondary min-h-12 min-w-12 px-3"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">Previous</span>
          </button>

          <button
            type="button"
            onClick={isPauseCard ? goNext : handleSkip}
            className="button button-quiet min-h-12 px-2.5 sm:px-4"
          >
            <SkipForward className="size-4" aria-hidden="true" />
            {isPauseCard ? 'Skip pause' : 'Skip'}
          </button>

          <button
            type="button"
            onClick={goNext}
            className="button button-primary group ml-auto min-h-12 flex-1 px-4 sm:flex-none sm:px-6"
          >
            {currentIndex + 1 >= totalSlots ? 'Finish session' : 'Next card'}
            <ArrowRight
              className="size-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </button>
        </div>

        {!isPauseCard && (
          <div
            aria-label="Optional card actions"
            role="group"
            className="flex flex-wrap items-center gap-x-1 gap-y-0.5 border-t border-paper-edge pt-2"
          >
            <button
              type="button"
              onClick={() => onToggleBookmark(currentCard.id)}
              aria-pressed={isBookmarked}
              className={`button button-quiet px-3 ${isBookmarked ? 'border-accent/25 bg-accent-soft text-accent-strong' : ''}`}
            >
              <Bookmark
                className={`h-4 w-4 ${isBookmarked ? 'animate-bookmark-pop' : ''}`}
                fill={isBookmarked ? 'currentColor' : 'none'}
                aria-hidden="true"
              />
              <span>{isBookmarked ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={handleGoDeeper}
              disabled={isLoadingDeeper}
              className="button button-quiet px-3"
            >
              {isLoadingDeeper ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Follow-up</span>
            </button>

            {canSwapCard && onSwapCard && (
              <button
                type="button"
                onClick={() => {
                  setCardDirection(1);
                  onSwapCard(currentIndex);
                }}
                className="button button-quiet px-3"
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Swap card</span>
              </button>
            )}
          </div>
        )}
      </footer>
    </div>
  );
}
