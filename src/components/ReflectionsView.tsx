import { useEffect, useState } from 'react';
import { Check, Edit3, Lock, Trash2, X } from 'lucide-react';
import { DatePerson, DateSession, PostDatePulse } from '../types';
import { REFLECTION_TAGS, STAGE_META } from '../utils/blueprint';

interface ReflectionsViewProps {
  sessions: DateSession[];
  people: DatePerson[];
  pulses: PostDatePulse[];
  preselectedSessionId?: string;
  onSavePulse: (pulse: Omit<PostDatePulse, 'id' | 'createdAt'>) => void;
  onUpdatePulse: (
    pulseId: string,
    updates: Omit<PostDatePulse, 'id' | 'createdAt' | 'isDemo'>,
  ) => void;
  onDeletePulse: (pulseId: string) => void;
  onOpenBlueprint: () => void;
}

const ENERGY_OPTIONS: Array<{ value: PostDatePulse['energy']; label: string }> = [
  { value: 'energized', label: 'Energized' },
  { value: 'calm', label: 'Calm & Safe' },
  { value: 'guarded', label: 'Guarded' },
  { value: 'drained', label: 'Drained' },
];

const RESPONSIVENESS_OPTIONS: Array<{
  value: PostDatePulse['perceivedResponsiveness'];
  label: string;
}> = [
  { value: 'high', label: 'I felt heard and understood.' },
  { value: 'moderate', label: 'It felt balanced.' },
  { value: 'low', label: 'I struggled to feel heard.' },
];

const DECISION_OPTIONS: Array<{ value: PostDatePulse['nextDecision']; label: string }> = [
  { value: 'yes', label: 'Yes, I’d like another date.' },
  { value: 'unsure', label: 'Curious, but I need more clarity.' },
  { value: 'no', label: 'I don’t feel aligned.' },
];

export function ReflectionsView({
  sessions,
  people,
  pulses,
  preselectedSessionId,
  onSavePulse,
  onUpdatePulse,
  onDeletePulse,
  onOpenBlueprint,
}: ReflectionsViewProps) {
  const preselectedSession = preselectedSessionId
    ? sessions.find((s) => s.id === preselectedSessionId)
    : undefined;

  const [editingPulseId, setEditingPulseId] = useState<string | null>(null);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(preselectedSession?.id || '');
  const [selectedPersonId, setSelectedPersonId] = useState<string>(
    preselectedSession?.personId || '',
  );
  const [energy, setEnergy] = useState<PostDatePulse['energy'] | ''>('');
  const [responsiveness, setResponsiveness] = useState<
    PostDatePulse['perceivedResponsiveness'] | ''
  >('');
  const [nextDecision, setNextDecision] = useState<PostDatePulse['nextDecision'] | ''>('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [privateNote, setPrivateNote] = useState('');
  const [error, setError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedSession && !editingPulseId) {
      setSelectedSessionId(preselectedSession.id);
      setSelectedPersonId(preselectedSession.personId || '');
    }
  }, [preselectedSessionId]);

  const resetForm = () => {
    setEditingPulseId(null);
    setSelectedSessionId('');
    setSelectedPersonId('');
    setEnergy('');
    setResponsiveness('');
    setNextDecision('');
    setSelectedTags([]);
    setPrivateNote('');
    setError('');
  };

  const handleSelectSession = (sessionId: string) => {
    setSelectedSessionId(sessionId);
    const linked = sessions.find((s) => s.id === sessionId);
    if (linked?.personId) {
      setSelectedPersonId(linked.personId);
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleStartEdit = (pulse: PostDatePulse) => {
    setEditingPulseId(pulse.id);
    setSelectedSessionId(pulse.sessionId || '');
    setSelectedPersonId(pulse.personId || '');
    setEnergy(pulse.energy);
    setResponsiveness(pulse.perceivedResponsiveness);
    setNextDecision(pulse.nextDecision);
    setSelectedTags([...pulse.tags]);
    setPrivateNote(pulse.privateNote || '');
    setError('');
    setStatusMessage('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!energy || !responsiveness || !nextDecision) {
      setError('Please answer the first three questions before saving your reflection.');
      return;
    }

    const payload = {
      sessionId: selectedSessionId || undefined,
      personId: selectedPersonId || undefined,
      energy,
      perceivedResponsiveness: responsiveness,
      nextDecision,
      tags: selectedTags,
      privateNote: privateNote.trim() || undefined,
    };

    if (editingPulseId) {
      onUpdatePulse(editingPulseId, payload);
      setStatusMessage('Reflection updated.');
    } else {
      onSavePulse(payload);
      setStatusMessage('Reflection saved privately to your device.');
    }

    resetForm();
    window.setTimeout(() => setStatusMessage(''), 4000);
  };

  const getSessionLabel = (s: DateSession) => {
    const person = people.find((p) => p.id === s.personId);
    const stageName =
      s.stage === 'movie' ? `Watch & Talk: ${s.movieTitle || 'Film'}` : STAGE_META[s.stage].title;
    const dateStr = new Date(s.startedAt).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
    return `${person ? `${person.nickname} · ` : ''}${stageName} · ${dateStr}`;
  };

  return (
    <div className="page-container py-6 sm:py-10">
      <div className="grid items-start gap-7 lg:grid-cols-12">
        <section aria-labelledby="reflection-heading" className="paper-card animate-editorial-up p-5 sm:p-8 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm text-accent-strong">
              <Lock className="size-4" aria-hidden="true" />
              <span>Saved on this device</span>
            </div>
            {editingPulseId && (
              <button
                type="button"
                onClick={resetForm}
                className="button button-quiet px-2"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel edit</span>
              </button>
            )}
          </div>

          <h1 id="reflection-heading" className="page-title mt-3">
            {editingPulseId ? 'Edit reflection' : 'Write a reflection'}
          </h1>
          <p className="mt-2 leading-relaxed text-ink-muted">
            Take a moment to notice how you felt and what stayed with you after the date.
          </p>

          {statusMessage && (
            <div
              role="status"
              className="animate-card-deal mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-accent-soft px-4 py-2 text-sm text-accent-strong"
            >
              <span className="flex items-center gap-2">
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{statusMessage}</span>
              </span>
              <button
                type="button"
                onClick={onOpenBlueprint}
                className="button button-quiet px-2 underline"
              >
                View Blueprint
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-6">
            {/* Optional Connection & Session Linking */}
            {(people.length > 0 || sessions.length > 0) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {people.length > 0 && (
                  <div>
                    <label
                      htmlFor="mirror-person"
                      className="block text-xs font-semibold text-ink mb-1.5"
                    >
                      Link to Connection (Optional)
                    </label>
                    <select
                      id="mirror-person"
                      value={selectedPersonId}
                      onChange={(e) => setSelectedPersonId(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-hairline bg-paper px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">Not linked to a person</option>
                      {people.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.nickname}
                          {p.isDemo ? ' (Example)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {sessions.length > 0 && (
                  <div>
                    <label
                      htmlFor="mirror-session"
                      className="block text-xs font-semibold text-ink mb-1.5"
                    >
                      Link to Date Session (Optional)
                    </label>
                    <select
                      id="mirror-session"
                      value={selectedSessionId}
                      onChange={(e) => handleSelectSession(e.target.value)}
                      className="w-full min-h-[44px] rounded-xl border border-hairline bg-paper px-3.5 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                    >
                      <option value="">Standalone reflection</option>
                      {sessions.map((s) => (
                        <option key={s.id} value={s.id}>
                          {getSessionLabel(s)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* 1. How did you feel afterward? */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-ink">
                How did you feel afterward?
              </legend>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {ENERGY_OPTIONS.map((opt) => {
                  const active = energy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setEnergy(opt.value);
                        if (error) setError('');
                      }}
                      aria-pressed={active}
                      className={`button px-3 ${
                        active
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'button-secondary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* 2. How did the conversation feel? */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-ink">
                How did the conversation feel?
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {RESPONSIVENESS_OPTIONS.map((opt) => {
                  const active = responsiveness === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setResponsiveness(opt.value);
                        if (error) setError('');
                      }}
                      aria-pressed={active}
                      className={`button justify-start px-3 text-left sm:justify-center sm:text-center ${
                        active
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'button-secondary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* 3. What feels right as your next step? */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-ink">
                What feels right as your next step?
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {DECISION_OPTIONS.map((opt) => {
                  const active = nextDecision === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setNextDecision(opt.value);
                        if (error) setError('');
                      }}
                      aria-pressed={active}
                      className={`button px-3 ${
                        active
                          ? 'border-accent bg-accent-soft text-accent-strong'
                          : 'button-secondary'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* 4. Which experiences stood out? */}
            <fieldset>
              <legend className="mb-2 text-sm font-semibold text-ink">
                Which experiences stood out? (Optional)
              </legend>
              <div className="flex flex-wrap gap-2">
                {REFLECTION_TAGS.map((tag) => {
                  const active = selectedTags.includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => toggleTag(tag)}
                      aria-pressed={active}
                      className={`min-h-[40px] rounded-lg border px-3 py-1.5 text-xs font-medium transition-all duration-150 ${
                        active
                          ? 'border-danger bg-danger/10 text-danger'
                          : 'border-hairline bg-paper-card text-ink-muted hover:text-ink'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {/* Optional Private Note */}
            <div>
              <label
                htmlFor="mirror-note"
                className="block text-xs font-semibold text-ink mb-1.5"
              >
                Private Note to Self (Optional)
              </label>
              <textarea
                id="mirror-note"
                rows={2}
                maxLength={1000}
                value={privateNote}
                onChange={(e) => setPrivateNote(e.target.value)}
                placeholder="What surprised you, felt easy, or left you curious?"
                className="w-full rounded-xl border border-hairline bg-paper px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-subtle focus:border-accent focus:bg-paper-card focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-ink-muted">
                Stored only in this browser. Excluded from shared keepsakes and excluded from AI by
                default.
              </p>
            </div>

            {error && (
              <p role="alert" className="text-xs text-danger font-medium">
                {error}
              </p>
            )}

            <button
              type="submit"
              className="button button-primary min-h-12 w-full"
            >
              {editingPulseId ? 'Save Updated Reflection' : 'Save Private Reflection'}
            </button>
          </form>
        </section>

        {/* Right: Chronological Reflection History with Edit & Delete */}
        <aside className="animate-editorial-up stagger-2 lg:col-span-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-serif text-2xl font-normal text-ink">
              Reflection History
            </h2>
            <span className="text-xs text-ink-muted tabular-nums">
              {pulses.length} {pulses.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>

          {pulses.length === 0 ? (
            <div className="rounded-2xl border border-hairline bg-paper-soft/70 p-6 text-xs leading-relaxed text-ink-muted">
              No reflections logged yet. Logging 2–3 private reflections helps you notice recurring
              patterns in your Dating Blueprint.
            </div>
          ) : (
            <ul className="space-y-3">
              {[...pulses]
                .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
                .map((pulse) => {
                  const energyLabel =
                    ENERGY_OPTIONS.find((e) => e.value === pulse.energy)?.label || pulse.energy;
                  const decisionLabel =
                    DECISION_OPTIONS.find((d) => d.value === pulse.nextDecision)?.label ||
                    pulse.nextDecision;
                  const linkedPerson = people.find((p) => p.id === pulse.personId);
                  const dateText = new Date(pulse.createdAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  });

                  return (
                    <li
                      key={pulse.id}
                      className="paper-card space-y-2.5 p-5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-ink-muted">
                          <span className="font-semibold text-ink">{energyLabel}</span>
                          {linkedPerson && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-ink">{linkedPerson.nickname}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{dateText}</span>
                          {pulse.isDemo && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-accent">Example</span>
                            </>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(pulse)}
                            aria-label={`Edit reflection from ${dateText}`}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-paper-soft hover:text-ink transition-colors"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(pulse.id)}
                            aria-label={`Delete reflection from ${dateText}`}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-danger/10 hover:text-danger transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-ink-muted">{decisionLabel}</p>

                      {pulse.tags.length > 0 && (
                        <p className="text-xs text-accent font-medium">
                          {pulse.tags.join(' · ')}
                        </p>
                      )}

                      {pulse.privateNote && (
                        <p className="font-serif italic text-base text-ink leading-relaxed">
                          “{pulse.privateNote}”
                        </p>
                      )}

                      {confirmDeleteId === pulse.id && (
                        <div className="pt-2 border-t border-hairline flex items-center justify-between gap-2 text-xs">
                          <span className="text-ink-muted">Delete this reflection?</span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                onDeletePulse(pulse.id);
                                setConfirmDeleteId(null);
                                if (editingPulseId === pulse.id) resetForm();
                              }}
                              className="min-h-[34px] rounded-lg bg-danger px-3 py-1 font-semibold text-white hover:bg-danger-strong"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[34px] rounded-lg border border-hairline bg-paper px-3 py-1 font-medium text-ink"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
