import { useState } from 'react';
import { ArrowRight, CalendarCheck, Check, Copy, Share2 } from 'lucide-react';
import { DateCard, DatePerson, DateSession } from '../types';
import { formatWhatsAppShareText, STAGE_META } from '../utils/blueprint';

interface SessionWrapViewProps {
  session: DateSession;
  cards: DateCard[];
  person?: DatePerson;
  onToggleCountedAsDate: (sessionId: string) => void;
  onLogMirror: (sessionId: string) => void;
  onDoneHome: () => void;
}

export function SessionWrapView({
  session,
  cards,
  person,
  onToggleCountedAsDate,
  onLogMirror,
  onDoneHome,
}: SessionWrapViewProps) {
  const [copied, setCopied] = useState(false);

  const bookmarkedCards = cards.filter(
    (c) => c.type !== 'pause' && session.bookmarkedCardIds.includes(c.id),
  );
  const exploredPromptsCount =
    session.cardsShownIds.filter((id) => !id.startsWith('pause-')).length ||
    cards.filter((c) => c.type !== 'pause').length;

  const stageTitle =
    session.stage === 'movie'
      ? `Watch & Talk: ${session.movieTitle || 'Movie Night'}`
      : STAGE_META[session.stage].title;

  const shareUrl = typeof window !== 'undefined' ? window.location.origin : 'https://twotable.app';
  const shareText = formatWhatsAppShareText(session, bookmarkedCards, shareUrl);

  const copyShareText = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      const el = document.createElement('textarea');
      el.value = shareText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2600);
    }
  };

  const handleShare = async () => {
    const share = (navigator as Partial<Navigator>).share;
    if (share) {
      try {
        await share.call(navigator, {
          title: 'TwoTable — Tonight’s Prompts',
          text: shareText,
        });
        return;
      } catch {
        // Fallback to clipboard if share sheet is dismissed or unsupported
      }
    }
    await copyShareText();
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-paper px-4 py-10 sm:px-6">
      <div className="w-full max-w-xl space-y-6">
        <div className="animate-editorial-up stagger-1 text-center sm:text-left">
          <p className="ink-note">
            {person ? `${stageTitle} with ${person.nickname}` : stageTitle}
          </p>
          <h1 className="page-title mt-1.5">
            Conversation complete
          </h1>
          <p className="mt-2 text-sm text-ink-muted tabular-nums">
            {exploredPromptsCount} {exploredPromptsCount === 1 ? 'prompt' : 'prompts'} explored ·{' '}
            {bookmarkedCards.length} {bookmarkedCards.length === 1 ? 'bookmark' : 'bookmarks'} saved
          </p>
        </div>

        {/* Explicit Date Count Recording (Prevents Automatic Double-Counting) */}
        {person && (
          <section className="animate-editorial-up stagger-1 rounded-2xl border border-hairline bg-paper-soft/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-ink-muted">
              <div className="font-semibold text-ink flex items-center gap-1.5">
                <CalendarCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>
                  {session.countedAsDate
                    ? `Recorded in ${person.nickname}’s date count (${person.datesCount} total)`
                    : `Count this session as Date #${person.datesCount + 1} with ${person.nickname}?`}
                </span>
              </div>
              <p className="mt-1">
                Opening or replaying a deck never changes your date count automatically.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onToggleCountedAsDate(session.id)}
              className={`button shrink-0 text-xs whitespace-nowrap ${
                session.countedAsDate ? 'button-secondary' : 'button-primary'
              }`}
            >
              {session.countedAsDate ? 'Undo Date Count' : `Record Date #${person.datesCount + 1}`}
            </button>
          </section>
        )}

        {/* Letterpress Keepsake Postcard */}
        <section className="paper-card animate-editorial-up stagger-2 p-6 sm:p-9">
          <div>
            <div className="flex items-center justify-between border-b border-dotted border-paper-edge pb-4">
              <span className="wordmark">TwoTable</span>
              <span className="text-xs text-ink-muted">{stageTitle}</span>
            </div>

            {bookmarkedCards.length > 0 ? (
              <div className="mt-6 space-y-4">
                <p className="text-sm font-medium text-accent-strong">
                  Bookmarked prompts from tonight (up to 3 included when sharing)
                </p>
                <ul className="space-y-4">
                  {bookmarkedCards.slice(0, 3).map((card, i) => (
                    <li
                      key={card.id}
                      className="font-serif text-lg sm:text-xl leading-snug text-ink"
                    >
                      <span className="mr-2 font-mono text-xs text-ink-subtle">0{i + 1}.</span>
                      “{card.text}”
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="mt-6">
                <p className="font-serif text-xl leading-snug text-ink">
                  We put the phones down and talked through {exploredPromptsCount} real{' '}
                  {exploredPromptsCount === 1 ? 'prompt' : 'prompts'} tonight.
                </p>
                <p className="mt-2 text-xs text-ink-muted">
                  Bookmark favorite prompts during Table Mode to feature them on your keepsake
                  postcard.
                </p>
              </div>
            )}

            <p className="mt-5 text-[11px] text-ink-muted">
              Shared text includes only your selected prompts—never private reflections, scenario
              choices, connection names, or Blueprint notes.
            </p>

            <div className="mt-5 pt-5 border-t border-hairline flex flex-col sm:flex-row gap-3">
              <button
                type="button"
                onClick={handleShare}
                className="button button-secondary min-h-12 flex-1"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Copied Prompts</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    <span>Share Tonight’s Prompts</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={copyShareText}
                aria-label="Copy formatted prompts text"
                className="button button-quiet min-h-12"
              >
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>Copy Text</span>
              </button>
            </div>
          </div>
        </section>

        <div className="animate-editorial-up stagger-3 flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() => onLogMirror(session.id)}
            className="button button-primary group min-h-12 flex-1"
          >
            <span>Write a reflection</span>
            <ArrowRight
              className="h-4 w-4 transition-transform duration-200 motion-safe:group-hover:translate-x-0.5"
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onDoneHome}
            className="button button-secondary min-h-12"
          >
            Back to conversations
          </button>
        </div>
      </div>
    </div>
  );
}
