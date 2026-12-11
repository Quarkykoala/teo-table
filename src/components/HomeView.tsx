import { useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { ArrowRight, ArrowUpRight, Play, Plus, SlidersHorizontal, Trash2, UserPlus, X } from 'lucide-react';
import borrowedPenArt from '../assets/images/borrowed-pen.webp';
import { ActiveSessionState, DatePerson, MetViaSource } from '../types';
import { recommendNextStage, STAGE_META } from '../utils/blueprint';
import { usePrefersReducedMotion } from '../usePrefersReducedMotion';

interface HomeViewProps {
  people: DatePerson[];
  demoLoaded: boolean;
  activeSession: ActiveSessionState | null;
  onQuickStart: () => void;
  onResumeSession: () => void;
  onDiscardActiveSession: () => void;
  onSelectPersonForDeck: (personId: string) => void;
  onInspectPerson: (personId: string) => void;
  onAddPerson: (nickname: string, metVia?: MetViaSource) => void;
  onLoadDemoData: () => void;
  onClearDemoData: () => void;
}

const MET_VIA_OPTIONS: MetViaSource[] = ['Hinge', 'Bumble', 'Matrimony', 'IRL', 'Friends', 'Other'];
const REVEAL_EASE = [0.22, 1, 0.36, 1] as const;
const SAMPLE_QUESTIONS = [
  'What’s one thing you could talk about for hours?',
  'What’s a story your oldest friend could tell about you?',
  'What did you spend whole afternoons doing as a kid?',
] as const;

export function HomeView({
  people,
  demoLoaded,
  activeSession,
  onQuickStart,
  onResumeSession,
  onDiscardActiveSession,
  onSelectPersonForDeck,
  onInspectPerson,
  onAddPerson,
  onLoadDemoData,
  onClearDemoData,
}: HomeViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [nickname, setNickname] = useState('');
  const [metVia, setMetVia] = useState<MetViaSource | ''>('');
  const [formError, setFormError] = useState('');
  const [imgError, setImgError] = useState(false);
  const [connectionFilter, setConnectionFilter] = useState<'active' | 'archived'>('active');
  const [sampleIndex, setSampleIndex] = useState(0);
  const sampleDialog = useRef<HTMLDialogElement>(null);
  const reduceMotion = usePrefersReducedMotion();

  const activePeople = people.filter((p) => p.status !== 'archived' && p.status !== 'ended');
  const archivedPeople = people.filter((p) => p.status === 'archived' || p.status === 'ended');
  const displayedPeople = connectionFilter === 'active' ? activePeople : archivedPeople;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nickname.trim();
    if (!cleaned) {
      setFormError('Enter a first name or nickname to track dates.');
      return;
    }
    onAddPerson(cleaned.slice(0, 80), metVia || undefined);
    setNickname('');
    setMetVia('');
    setFormError('');
    setShowAddForm(false);
    setConnectionFilter('active');
  };

  return (
    <div>
      {activeSession && (
        <div className="border-b border-hairline bg-paper-soft">
          <section
            aria-label="In-progress session"
            className="page-container flex flex-wrap items-center justify-between gap-3 py-3"
          >
            <div className="text-sm">
              <p className="font-semibold">Continue your conversation</p>
              <p className="mt-0.5 text-ink-muted tabular-nums">
                Card {activeSession.currentIndex + 1} of {activeSession.cards.length}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={onResumeSession} className="button button-primary">
                <Play className="size-3.5" aria-hidden="true" />
                Resume session
              </button>
              <button type="button" onClick={onDiscardActiveSession} className="button button-quiet">
                Dismiss
              </button>
            </div>
          </section>
        </div>
      )}

      <section
        aria-labelledby="home-heading"
        className="relative isolate overflow-hidden border-b border-hairline bg-paper"
      >
        {!imgError && (
          <m.img
            src={borrowedPenArt}
            alt="A blue-ink drawing of two people leaning toward each other across a table"
            onError={() => setImgError(true)}
            fetchPriority="high"
            className="hero-illustration pointer-events-none -z-20"
            initial={reduceMotion ? false : { scale: 1.025, opacity: 0.35 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={reduceMotion ? { duration: 0 } : { duration: 0.9, ease: REVEAL_EASE }}
          />
        )}
        <div className="hero-wash pointer-events-none absolute inset-0 -z-10" aria-hidden="true" />

        <div className="page-container hero-content relative">
          <m.div
            className="min-w-0 max-w-[45rem] md:w-[58%]"
            initial={reduceMotion ? false : { y: 22, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={reduceMotion ? { duration: 0 } : { delay: 0.08, duration: 0.7, ease: REVEAL_EASE }}
          >
            <h1
              id="home-heading"
              className="text-[clamp(3.6rem,6.3vw,6.65rem)] leading-[0.91] font-normal tracking-[-0.025em] text-wrap-normal text-ink"
            >
              <span className="block">Ask the thing</span>{' '}
              <em className="mt-1 block font-note text-[0.82em] leading-[0.98] font-semibold tracking-[-0.055em] not-italic text-accent-strong">
                you almost asked.
              </em>
            </h1>
            <p className="mt-5 max-w-[32ch] text-base leading-relaxed text-ink sm:mt-7 sm:text-lg">
              A few questions for the stories that take a while to come out.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-2.5 sm:mt-6">
              <m.button
                type="button"
                aria-haspopup="dialog"
                onClick={() => sampleDialog.current?.showModal()}
                whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                className="button button-primary group min-h-12 px-5"
              >
                Try a card
                <ArrowUpRight
                  className="size-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5"
                  aria-hidden="true"
                />
              </m.button>
              <button
                type="button"
                onClick={onQuickStart}
                className="button button-quiet px-3 underline decoration-accent/55 underline-offset-4"
              >
                Choose a deck
              </button>
            </div>
          </m.div>
        </div>
      </section>

      <dialog ref={sampleDialog} aria-labelledby="sample-title" className="sample-dialog">
        <div className="flex items-center justify-between gap-3">
          <h2 id="sample-title" className="wordmark">
            <span className="max-md:sr-only">Try a card</span>
            <span aria-hidden="true" className="md:hidden">TwoTable</span>
          </h2>
          <button
            type="button"
            onClick={() => sampleDialog.current?.close()}
            className="button button-quiet size-11 px-0"
            aria-label="Close sample card"
          >
            <span aria-hidden="true" className="md:hidden">Home</span>
            <X className="size-4 max-md:hidden" aria-hidden="true" />
          </button>
        </div>
        <p className="mt-5 text-sm font-semibold tabular-nums md:mt-2">
          Prompt {sampleIndex + 1} of {SAMPLE_QUESTIONS.length}
        </p>
        <div className="mt-2.5 h-0.5 bg-paper-edge/75" aria-hidden="true">
          <div
            className="h-full bg-accent-strong transition-[width] duration-500 ease-out"
            style={{ width: `${((sampleIndex + 1) / SAMPLE_QUESTIONS.length) * 100}%` }}
          />
        </div>
        <div className="mt-5 [perspective:700px]" aria-live="polite">
          <AnimatePresence initial={false} mode="wait">
            <m.article
              key={sampleIndex}
              className="paper-card flex min-h-[clamp(16rem,59dvh,32rem)] flex-col justify-center p-5 md:min-h-[clamp(15rem,46dvh,25rem)] md:p-8"
              initial={reduceMotion ? false : { rotateX: -45, y: 16, opacity: 0 }}
              animate={{ rotateX: 0, y: 0, opacity: 1 }}
              exit={reduceMotion ? undefined : { rotateX: 25, y: -7, opacity: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.28, ease: REVEAL_EASE }}
            >
              <p className="ink-note">Curiosity</p>
              <p className="mt-3 font-serif text-[clamp(2.45rem,11vw,3.4rem)] leading-[1.02] tracking-[-0.016em] text-pretty">
                {SAMPLE_QUESTIONS[sampleIndex]}
              </p>
              <p className="mt-4 text-sm text-ink-muted">Take turns answering.</p>
            </m.article>
          </AnimatePresence>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              sampleDialog.current?.close();
              onQuickStart();
            }}
            className="button button-quiet px-2"
          >
            Choose a deck
          </button>
          <button
            type="button"
            onClick={() => setSampleIndex((current) => (current + 1) % SAMPLE_QUESTIONS.length)}
            className="button button-primary flex-1 md:flex-none"
          >
            Next card <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
      </dialog>

      <section aria-labelledby="connections-heading" className="page-container space-y-5 py-8 sm:py-11">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 id="connections-heading" className="font-serif text-3xl font-normal tracking-tight text-ink">
              Connections
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-ink-muted">
              Keep dates and reflections together on this device.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {archivedPeople.length > 0 && (
              <div
                role="group"
                aria-label="Filter connections"
                className="inline-flex items-center gap-1 rounded-xl border border-hairline bg-paper-soft p-1"
              >
                <button
                  type="button"
                  onClick={() => setConnectionFilter('active')}
                  aria-pressed={connectionFilter === 'active'}
                  className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    connectionFilter === 'active'
                      ? 'bg-paper-card text-ink shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Active ({activePeople.length})
                </button>
                <button
                  type="button"
                  onClick={() => setConnectionFilter('archived')}
                  aria-pressed={connectionFilter === 'archived'}
                  className={`min-h-[36px] rounded-lg px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    connectionFilter === 'archived'
                      ? 'bg-paper-card text-ink shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Archived ({archivedPeople.length})
                </button>
              </div>
            )}

            {demoLoaded && (
              <button
                type="button"
                onClick={onClearDemoData}
                className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-hairline bg-paper px-3.5 py-2 text-xs font-medium text-ink-muted hover:text-danger hover:border-danger/50 transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Example Data</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowAddForm((prev) => !prev);
                setFormError('');
              }}
              aria-expanded={showAddForm}
              className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-hairline bg-paper-card px-4 py-2 text-xs font-semibold text-ink hover:bg-paper-soft transition-colors whitespace-nowrap shrink-0"
            >
              {showAddForm ? (
                <>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Cancel</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add connection</span>
                </>
              )}
            </button>
          </div>
        </div>

        {showAddForm && (
          <form
            onSubmit={handleSubmit}
            className="paper-card animate-card-deal space-y-4 p-5 sm:p-6"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="person-nickname"
                  className="block text-xs font-semibold text-ink mb-1.5"
                >
                  First Name or Nickname
                </label>
                <input
                  id="person-nickname"
                  type="text"
                  value={nickname}
                  onChange={(e) => {
                    setNickname(e.target.value);
                    if (formError) setFormError('');
                  }}
                  placeholder="e.g. Meera"
                  className="w-full min-h-[44px] rounded-xl border border-hairline bg-paper px-3.5 py-2 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:bg-paper-card focus:outline-none"
                />
                {formError && (
                  <p role="alert" className="mt-1.5 text-xs text-danger">
                    {formError}
                  </p>
                )}
              </div>

              <div>
                <span className="block text-xs font-semibold text-ink mb-1.5">
                  Where You Met (Optional)
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMetVia('')}
                    aria-pressed={metVia === ''}
                    className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      metVia === ''
                        ? 'bg-ink text-paper'
                        : 'bg-paper-soft text-ink-muted hover:text-ink'
                    }`}
                  >
                    Skip
                  </button>
                  {MET_VIA_OPTIONS.map((source) => {
                    const selected = metVia === source;
                    return (
                      <button
                        key={source}
                        type="button"
                        onClick={() => setMetVia(source)}
                        aria-pressed={selected}
                        className={`min-h-[40px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          selected
                            ? 'bg-ink text-paper'
                            : 'bg-paper-soft text-ink-muted hover:text-ink'
                        }`}
                      >
                        {source}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                className="min-h-[44px] rounded-xl bg-ink px-6 py-2.5 text-sm font-medium text-paper hover:bg-ink-hover transition-colors"
              >
                Save Connection
              </button>
            </div>
          </form>
        )}

        {people.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-hairline bg-paper-soft/55 p-4 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-accent-soft text-accent-strong">
                <UserPlus className="size-[18px]" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-ink">No connections yet</h3>
                <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">
                  You can start a conversation without adding anyone.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onLoadDemoData}
              className="button button-quiet"
            >
              Load example dates
            </button>
          </div>
        ) : displayedPeople.length === 0 ? (
          <div className="rounded-2xl border border-hairline bg-paper-soft/60 p-6 text-xs text-ink-muted">
            No {connectionFilter} connections right now.
          </div>
        ) : (
          <ul className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {displayedPeople.map((person) => {
              const nextStage = recommendNextStage(person);
              const stageInfo = STAGE_META[nextStage];
              const initial = person.nickname.slice(0, 1).toUpperCase();
              return (
                <li
                  key={person.id}
                  className="paper-card flex flex-col justify-between p-5 transition-colors duration-200 hover:border-ink-subtle/70"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        aria-hidden="true"
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-paper-soft font-serif text-lg font-medium text-ink"
                      >
                        {initial}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-base font-semibold text-ink truncate">
                            {person.nickname}
                          </span>
                          {person.isDemo && (
                            <span className="text-[11px] font-medium text-accent shrink-0">
                              Example
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-ink-muted tabular-nums truncate">
                          {person.metVia ? `Met via ${person.metVia} · ` : ''}
                          {person.datesCount} {person.datesCount === 1 ? 'date' : 'dates'}
                        </div>
                        <div className="mt-1 text-xs font-medium text-accent truncate">
                          Suggested: {stageInfo.title}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onInspectPerson(person.id)}
                      aria-label={`View history and edit ${person.nickname}`}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:bg-paper-soft hover:text-ink transition-colors"
                    >
                      <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="mt-4 pt-3 border-t border-hairline/80 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onInspectPerson(person.id)}
                      className="min-h-[40px] rounded-lg px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-paper-soft hover:text-ink transition-colors whitespace-nowrap"
                    >
                      History &amp; Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectPersonForDeck(person.id)}
                      className="button button-secondary group px-3 text-xs whitespace-nowrap"
                    >
                      <span>Start Deck</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                        aria-hidden="true"
                      />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
