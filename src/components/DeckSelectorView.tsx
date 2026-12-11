import { useState } from 'react';
import { m } from 'motion/react';
import { ArrowLeft, ArrowRight, Clock, Film, Loader2, RefreshCw } from 'lucide-react';
import sparkCover from '../assets/images/deck_spark_cover_1794578285581.jpg';
import storyCover from '../assets/images/deck_story_cover_1794578286516.jpg';
import alignmentCover from '../assets/images/deck_alignment_cover_1794578286907.jpg';
import { buildFallbackMovieCards, SEED_CARDS } from '../data/seedCards';
import { DateCard, DatePerson, DeckStage } from '../types';
import { getStageCardStats, recommendNextStage, STAGE_META } from '../utils/blueprint';
import { usePrefersReducedMotion } from '../usePrefersReducedMotion';

interface DeckSelectorViewProps {
  person?: DatePerson;
  seenCardIds: Set<string>;
  aiEnabled: boolean;
  onBack: () => void;
  onOpenPrivacySettings: () => void;
  onStartStandardDeck: (stage: Exclude<DeckStage, 'movie'>, length: 5 | 10 | 15) => void;
  onStartMovieDeck: (
    movieTitle: string,
    cards: DateCard[],
    sourceMode: 'movie-ai' | 'movie-fallback',
  ) => void;
  onStartExercise555: () => void;
}

const STAGE_ORDER: Array<Exclude<DeckStage, 'movie'>> = ['spark', 'story', 'alignment'];

const STAGE_COVERS: Record<Exclude<DeckStage, 'movie'>, string> = {
  spark: sparkCover,
  story: storyCover,
  alignment: alignmentCover,
};

export function DeckSelectorView({
  person,
  seenCardIds,
  aiEnabled,
  onBack,
  onOpenPrivacySettings,
  onStartStandardDeck,
  onStartMovieDeck,
  onStartExercise555,
}: DeckSelectorViewProps) {
  const recommended = recommendNextStage(person);
  const reduceMotion = usePrefersReducedMotion();
  const [sessionLength, setSessionLength] = useState<5 | 10 | 15>(5);
  const [movieTitle, setMovieTitle] = useState('');
  const [movieStage, setMovieStage] = useState<Exclude<DeckStage, 'movie'>>(recommended);
  const [isGenerating, setIsGenerating] = useState(false);
  const [movieError, setMovieError] = useState('');

  const requestAiMovieCards = async () => {
    const cleaned = movieTitle.trim();
    if (!cleaned || cleaned.length < 2) {
      setMovieError('Enter a movie or series title (at least 2 characters).');
      return;
    }

    if (!aiEnabled) {
      setMovieError(
        'AI prompt generation is currently turned off in Privacy & Preferences. Enable Gemini or use the built-in Film & Series prompts below.',
      );
      return;
    }

    setMovieError('');
    setIsGenerating(true);

    try {
      const response = await fetch('/api/gemini/movie-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ movieTitle: cleaned, stage: movieStage }),
      });
      const data = (await response.json()) as { cards?: DateCard[]; error?: string };

      if (!response.ok || !data.cards || data.cards.length === 0) {
        setMovieError(data.error || 'Unable to generate Watch & Talk cards right now.');
        return;
      }

      onStartMovieDeck(cleaned, data.cards, 'movie-ai');
    } catch {
      setMovieError(
        'Network error reaching the server. You can retry or launch the built-in Film & Series prompts.',
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleGenerateMovie = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestAiMovieCards();
  };

  const handleUseFallbackMovieDeck = () => {
    const cleaned = movieTitle.trim();
    if (!cleaned || cleaned.length < 2) {
      setMovieError('Enter a movie or series title first.');
      return;
    }
    const fallbackCards = buildFallbackMovieCards(cleaned, movieStage);
    onStartMovieDeck(cleaned, fallbackCards, 'movie-fallback');
  };

  return (
    <div className="page-container py-5 sm:py-9">
      <header className="animate-editorial-up flex flex-wrap items-end justify-between gap-5 border-b border-hairline pb-6">
        <div className="min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="button button-quiet -ml-2 px-2"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to conversations</span>
          </button>
          <h1 className="page-title mt-2 break-words">
            {person ? `Choose a deck for ${person.nickname}` : 'Choose a deck'}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted sm:text-base">
            Start with a topic that feels comfortable for both of you.
          </p>
        </div>

        <div className="space-y-1.5">
          <p id="session-length-label" className="text-sm font-semibold text-ink">How many prompts?</p>
          <div
            role="group"
            aria-labelledby="session-length-label"
            className="inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl bg-paper-soft p-1"
          >
            {(
              [
                { value: 5, label: '5 prompts' },
                { value: 10, label: '10 prompts' },
                { value: 15, label: '15 prompts' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setSessionLength(opt.value)}
                aria-pressed={sessionLength === opt.value}
                className={`min-h-11 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  sessionLength === opt.value
                    ? 'bg-paper-card font-semibold text-accent-strong shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <p className="text-sm text-ink-muted">
            A pause is included after every four prompts.
          </p>
        </div>
      </header>

      <div className="mt-6 grid items-start gap-7 lg:grid-cols-12">
        {/* Left: 3 Illustrated Progressive Decks */}
        <div className="lg:col-span-7 space-y-4">
          {STAGE_ORDER.map((stage, index) => {
            const meta = STAGE_META[stage];
            const stats = getStageCardStats(stage, SEED_CARDS, seenCardIds);
            const isRecommended = person && recommended === stage;
            const hasExploredPrompts = stats.unseen < stats.total;
            return (
              <m.button
                key={stage}
                type="button"
                onClick={() => onStartStandardDeck(stage, sessionLength)}
                initial={reduceMotion ? false : { y: 32, opacity: 0.25 }}
                animate={{ y: 0, opacity: 1 }}
                transition={reduceMotion ? { duration: 0 } : { delay: index * 0.09, duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
                whileTap={reduceMotion ? undefined : { scale: 0.985 }}
                className={`paper-card group relative flex w-full items-stretch overflow-hidden text-left transition-colors duration-200 hover:border-accent ${
                  isRecommended ? 'border-accent' : ''
                }`}
              >
                <div className="deck-illustration relative w-20 shrink-0 overflow-hidden sm:w-40">
                  <img
                    src={STAGE_COVERS[stage]}
                    alt=""
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 motion-safe:group-hover:scale-105"
                  />
                </div>

                <div className="flex min-w-0 flex-1 items-center justify-between gap-2.5 p-3.5 sm:gap-4 sm:p-5">
                  <div className="min-w-0">
                    <h2 className="font-serif text-[1.7rem] leading-none font-normal text-ink transition-colors group-hover:text-accent-strong sm:text-3xl">
                      {meta.title}
                    </h2>
                    <p className="mt-1 text-sm leading-relaxed text-ink-muted">
                      {meta.subtitle}
                    </p>
                    {(isRecommended || hasExploredPrompts) && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-subtle">
                        {isRecommended && <span className="font-semibold text-accent-strong">Suggested</span>}
                        {hasExploredPrompts && (
                          <span className="tabular-nums">
                            {stats.unseen > 0 ? `${stats.unseen} new prompts` : 'All prompts explored'}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <ArrowRight
                    className="size-5 shrink-0 text-accent-strong transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                </div>
              </m.button>
            );
          })}
        </div>

        {/* Right: Watch & Talk + Optional 5-5-5 Communication Exercise */}
        <div className="lg:col-span-5 space-y-5">
          <section className="animate-editorial-up stagger-3 rounded-2xl border border-hairline bg-paper-soft/55 p-5 sm:p-6">
            <h2 className="flex items-center gap-2.5 font-serif text-2xl font-normal text-ink">
              <Film className="size-[18px] shrink-0 text-accent-strong" aria-hidden="true" />
              Talk about a movie or show
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-muted">
              Pick something you’ve watched together for four prompts about the choices,
              feelings, and values it brought up.
            </p>

            <form onSubmit={handleGenerateMovie} className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="movie-title-input"
                  className="block text-xs font-semibold text-ink mb-1.5"
                >
                  Movie or Series Title
                </label>
                <input
                  id="movie-title-input"
                  type="text"
                  maxLength={120}
                  value={movieTitle}
                  onChange={(e) => {
                    setMovieTitle(e.target.value);
                    if (movieError) setMovieError('');
                  }}
                  placeholder="e.g. Before Sunrise, Past Lives, The Bear"
                  className="w-full min-h-[46px] rounded-xl border border-hairline bg-paper-card px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-xs font-semibold text-ink mb-1.5">
                  Conversation Stage
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {STAGE_ORDER.map((stage) => {
                    const selected = movieStage === stage;
                    return (
                      <button
                        key={stage}
                        type="button"
                        onClick={() => setMovieStage(stage)}
                        aria-pressed={selected}
                        className={`min-h-[42px] rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-ink text-paper'
                            : 'bg-paper-card border border-hairline text-ink-muted hover:text-ink'
                        }`}
                      >
                        {stage === 'spark'
                          ? 'Dates 1–2'
                          : stage === 'story'
                            ? 'Dates 3–4'
                            : 'Dates 5+'}
                      </button>
                    );
                  })}
                </div>
              </div>

              <p className="text-[11px] leading-relaxed text-ink-muted">
                {aiEnabled
                  ? 'Sends only the title and selected stage to Gemini—no personal history or names.'
                  : 'AI generation is currently off. You can enable it in Privacy or use built-in prompts.'}
              </p>

              {movieError && (
                <div
                  role="alert"
                  className="rounded-xl bg-danger/10 px-3.5 py-3 text-xs text-danger-strong space-y-2.5"
                >
                  <p>{movieError}</p>
                  <div className="flex flex-wrap gap-2">
                    {aiEnabled ? (
                      <button
                        type="button"
                        onClick={requestAiMovieCards}
                        disabled={isGenerating}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-paper-card px-3 py-1.5 text-xs font-semibold text-ink border border-hairline hover:bg-paper"
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Retry Gemini</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={onOpenPrivacySettings}
                        className="inline-flex min-h-[36px] items-center rounded-lg bg-paper-card px-3 py-1.5 text-xs font-semibold text-ink border border-hairline hover:bg-paper"
                      >
                        Privacy &amp; AI Settings
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleUseFallbackMovieDeck}
                      className="inline-flex min-h-[36px] items-center rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-paper hover:bg-ink-hover"
                    >
                      Use Built-in Prompts
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <button
                  type="submit"
                  disabled={isGenerating}
                  className="button button-primary min-h-12 w-full"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Crafting 4 prompts...</span>
                    </>
                  ) : (
                    <>
                      <span>Generate 4 AI Movie Prompts</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleUseFallbackMovieDeck}
                  className="flex w-full min-h-[42px] items-center justify-center rounded-xl border border-hairline bg-paper-card px-4 py-2 text-xs font-medium text-ink-muted hover:text-ink hover:bg-paper transition-colors"
                >
                  Play Built-in Film &amp; Series Prompts (No AI)
                </button>
              </div>
            </form>
          </section>

          {/* Optional 5-5-5 Communication Exercise */}
          <section className="paper-card animate-editorial-up stagger-4 p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-accent">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Optional Communication Aid · 15 mins</span>
                </div>
                <h3 className="mt-1 font-serif text-lg font-medium text-ink">
                  5-5-5 Guided Listening
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                  Five minutes each for uninterrupted sharing, followed by five minutes of mutual
                  discussion.
                </p>
              </div>
              <button
                type="button"
                onClick={onStartExercise555}
                className="button button-secondary shrink-0 px-3.5 text-xs whitespace-nowrap"
              >
                Open Timer
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
