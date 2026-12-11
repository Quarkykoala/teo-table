import { useState } from 'react';
import { ChevronDown, ChevronUp, Loader2, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { SEED_CARDS } from '../data/seedCards';
import {
  AppPreferences,
  BlueprintSummary,
  DateSession,
  PostDatePulse,
  SpectrumTraitKey,
  UserBlueprint,
} from '../types';
import {
  aggregateBookmarkedPillars,
  buildDeterministicBlueprintSummary,
  describeSpectrumTendency,
  getSpectrumCitations,
} from '../utils/blueprint';

interface BlueprintViewProps {
  blueprint: UserBlueprint;
  preferences: AppPreferences;
  sessions: DateSession[];
  pulses: PostDatePulse[];
  onUpdateAiSummary: (summary: BlueprintSummary) => void;
  onUpdatePreferences: (updates: Partial<AppPreferences>) => void;
  onLoadDemoData: () => void;
  onStartDate: () => void;
}

interface SpectrumConfig {
  key: SpectrumTraitKey;
  title: string;
  leftLabel: string;
  rightLabel: string;
}

const SPECTRUMS: SpectrumConfig[] = [
  {
    key: 'spontaneityVsPlanning',
    title: 'Rhythm & Structure',
    leftLabel: 'Structured Planner',
    rightLabel: 'Spontaneous Explorer',
  },
  {
    key: 'familyInterdependence',
    title: 'Extended Family Boundaries',
    leftLabel: 'Independent Couple Unit',
    rightLabel: 'Family-Woven',
  },
  {
    key: 'conflictRepairSpeed',
    title: 'Conflict Repair Preferences',
    leftLabel: 'Reflect & Cool Down First',
    rightLabel: 'Resolve Immediately',
  },
  {
    key: 'careerVsRoots',
    title: 'Mobility & Roots',
    leftLabel: 'Deeply Rooted',
    rightLabel: 'Career & City Mobile',
  },
];

export function BlueprintView({
  blueprint,
  preferences,
  sessions,
  pulses,
  onUpdateAiSummary,
  onUpdatePreferences,
  onLoadDemoData,
  onStartDate,
}: BlueprintViewProps) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [aiError, setAiError] = useState('');
  const [expandedSpectrum, setExpandedSpectrum] = useState<SpectrumTraitKey | null>(null);

  const totalScenarioEvidence = Object.values(blueprint.dimensions.evidenceCounts).reduce(
    (a, b) => a + b,
    0,
  );
  const hasAnyData = sessions.length > 0 || pulses.length > 0;
  const hasEnoughEvidenceForAi = totalScenarioEvidence >= 2 || pulses.length >= 2;
  const breakdown = blueprint.completenessBreakdown;

  const citationsByDomain = getSpectrumCitations(sessions, SEED_CARDS);
  const localSummary = buildDeterministicBlueprintSummary(
    blueprint.dimensions,
    sessions,
    pulses,
    SEED_CARDS,
  );

  const handleGenerateInsights = async () => {
    if (!preferences.allowBlueprintAi) {
      setAiError('Turn on the Blueprint AI opt-in toggle below before sending data to Gemini.');
      return;
    }
    if (!hasEnoughEvidenceForAi) {
      setAiError(
        'Record at least 2 scenario stances or 2 private reflections first so Gemini can ground insights in real observations.',
      );
      return;
    }

    setAiError('');
    setIsAnalyzing(true);
    try {
      const bookmarkedPillars = aggregateBookmarkedPillars(sessions, SEED_CARDS);
      const response = await fetch('/api/gemini/blueprint-insights', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          consentGranted: true,
          includePrivateNotes: preferences.includePrivateNotesInAi,
          dimensions: {
            spontaneityVsPlanning: blueprint.dimensions.spontaneityVsPlanning,
            familyInterdependence: blueprint.dimensions.familyInterdependence,
            conflictRepairSpeed: blueprint.dimensions.conflictRepairSpeed,
            careerVsRoots: blueprint.dimensions.careerVsRoots,
          },
          evidenceCounts: blueprint.dimensions.evidenceCounts,
          topicsExploredCount: blueprint.dimensions.topicsExploredCount,
          bookmarkedPillars,
          pulses: pulses.map((p) => ({
            energy: p.energy,
            perceivedResponsiveness: p.perceivedResponsiveness,
            nextDecision: p.nextDecision,
            tags: p.tags,
            ...(preferences.includePrivateNotesInAi && p.privateNote
              ? { privateNote: p.privateNote }
              : {}),
          })),
          sessionCount: sessions.length,
        }),
      });
      const data = (await response.json()) as {
        summary?: BlueprintSummary;
        error?: string;
      };
      if (!response.ok || !data.summary) {
        setAiError(data.error || 'Could not synthesize your Blueprint via Gemini right now.');
        return;
      }
      onUpdateAiSummary(data.summary);
    } catch {
      setAiError(
        'Network error reaching Gemini. Your on-device Local Pattern Summary below remains available.',
      );
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="page-container space-y-7 py-6 sm:py-10">
      <section
        aria-labelledby="blueprint-heading"
        className="paper-card animate-editorial-up space-y-5 p-5 sm:p-8"
      >
        <div>
          <h1 id="blueprint-heading" className="page-title break-words">
            {preferences.userName
              ? `${preferences.userName}’s Dating Blueprint`
              : 'My Dating Blueprint'}
          </h1>
          <p className="mt-2 max-w-[58ch] leading-relaxed text-ink-muted">
            Notice patterns in your own choices and reflections over time.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-ink-muted tabular-nums">
            <span>
              {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {pulses.length} {pulses.length === 1 ? 'reflection' : 'reflections'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Conversation topics explored: {blueprint.dimensions.topicsExploredCount}/7 (
              {blueprint.dimensions.promptsExploredCount} prompts)
            </span>
          </div>
        </div>

        <details className="border-t border-hairline pt-2">
          <summary className="min-h-11 cursor-pointer rounded-lg py-3 text-sm font-semibold text-accent-strong">
            What your Blueprint is based on
          </summary>
          <div className="animate-editorial-up space-y-3 pb-1">
            <p className="text-sm leading-relaxed text-ink-muted">
              You’ve recorded {blueprint.completenessPercent}% of the suggested activities.
            </p>
            <div className="grid gap-3 text-sm tabular-nums sm:grid-cols-3">
              <div className="rounded-xl bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 font-medium text-ink">
                  <span>Scenario choices</span>
                  <span>
                    {breakdown.scenarioCount}/{breakdown.scenarioTarget}
                  </span>
                </div>
                <div className="mt-1 text-xs text-ink-muted">
                  Contributes {breakdown.scenarioPercent}% (of 45%)
                </div>
              </div>
              <div className="rounded-xl bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 font-medium text-ink">
                  <span>Private reflections</span>
                  <span>
                    {breakdown.reflectionCount}/{breakdown.reflectionTarget}
                  </span>
                </div>
                <div className="mt-1 text-xs text-ink-muted">
                  Contributes {breakdown.reflectionPercent}% (of 35%)
                </div>
              </div>
              <div className="rounded-xl bg-paper px-3.5 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-x-2 font-medium text-ink">
                  <span>Stages explored</span>
                  <span>
                    {breakdown.stagesExploredCount}/{breakdown.stagesTarget}
                  </span>
                </div>
                <div className="mt-1 text-xs text-ink-muted">
                  Contributes {breakdown.stagePercent}% (of 20%)
                </div>
              </div>
            </div>
          </div>
        </details>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Preference Spectrums (-10 to +10) with Evidence & Citations */}
        <section className="paper-card animate-editorial-up stagger-2 space-y-6 p-6 sm:p-7 lg:col-span-6">
          <div>
            <h2 className="font-serif text-2xl font-normal text-ink">
              Preference Spectrums
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              Mapped from -10 to +10 strictly from your own explicitly recorded Scenario choices.
              Preferences naturally evolve—never permanent personality labels.
            </p>
          </div>

          <div className="space-y-6">
            {SPECTRUMS.map((item) => {
              const count = blueprint.dimensions.evidenceCounts[item.key];
              const value = blueprint.dimensions[item.key];
              const markerLeftPercent = ((value + 10) / 20) * 100;
              const citations = citationsByDomain[item.key];
              const isExpanded = expandedSpectrum === item.key;

              return (
                <div key={item.key} className="space-y-2 pb-5 border-b border-hairline/70 last:border-b-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-ink">{item.title}</span>
                    <span className="font-mono text-ink-muted tabular-nums">
                      {count === 0
                        ? 'Limited evidence'
                        : `${value > 0 ? `+${value}` : value} · ${count} ${
                            count === 1 ? 'choice' : 'choices'
                          }`}
                    </span>
                  </div>

                  {count > 0 ? (
                    <div className="relative h-2.5 w-full rounded-full bg-paper-soft">
                      <div
                        aria-hidden="true"
                        className="absolute top-0 bottom-0 left-1/2 w-px bg-ink-subtle/45"
                      />
                      <div
                        className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-paper-card bg-accent-strong transition-all duration-500 ease-out"
                        style={{ left: `${markerLeftPercent}%` }}
                      />
                    </div>
                  ) : (
                    <div className="h-2.5 w-full rounded-full border border-dashed border-ink-subtle/40 bg-paper" />
                  )}

                  <div className="flex items-center justify-between text-[11px] text-ink-muted">
                    <span>{item.leftLabel}</span>
                    <span>{item.rightLabel}</span>
                  </div>

                  <p className="text-xs leading-relaxed text-ink-muted">
                    {describeSpectrumTendency(item.key, value, count)}
                  </p>

                  {citations.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedSpectrum(isExpanded ? null : item.key)
                        }
                        aria-expanded={isExpanded}
                        className="inline-flex min-h-[36px] items-center gap-1 text-[11px] font-medium text-accent hover:text-accent-strong"
                      >
                        <span>
                          {isExpanded ? 'Hide recorded choices' : 'View recorded evidence'}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>

                      {isExpanded && (
                        <ul className="mt-2 space-y-2 rounded-xl bg-paper p-3 text-xs text-ink-muted">
                          {citations.map((c) => (
                            <li key={c.cardId} className="space-y-0.5">
                              <div className="text-ink font-medium">“{c.choiceLabel}”</div>
                              <div className="text-[11px] text-ink-muted">
                                On: {c.cardText}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!hasAnyData && (
            <div className="rounded-2xl bg-paper border border-hairline p-4 text-xs text-ink-muted flex flex-wrap items-center justify-between gap-3">
              <span>Play scenario cards or load example dates to populate your spectrums.</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onLoadDemoData}
                  className="min-h-[38px] rounded-lg border border-hairline bg-paper-card px-3 py-1.5 font-medium text-ink hover:bg-paper-soft"
                >
                  Load Example Data
                </button>
                <button
                  type="button"
                  onClick={onStartDate}
                  className="min-h-[38px] rounded-lg bg-danger px-3 py-1.5 font-medium text-white hover:bg-danger-strong"
                >
                  Play Deck
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Right: On-Device Local Summary + Opt-In Gemini Pattern Insights */}
        <div className="lg:col-span-6 space-y-6">
          {/* Deterministic On-Device Summary (Always Available Without AI) */}
          <section className="paper-card animate-editorial-up stagger-3 space-y-4 p-6 sm:p-7">
            <div>
              <p className="text-xs font-medium text-accent">On-Device Summary · No AI</p>
              <h2 className="mt-1 font-serif text-2xl font-normal text-ink">
                Local Pattern Summary
              </h2>
              <p className="mt-1 text-xs text-ink-muted">{localSummary.evidenceNote}</p>
            </div>

            <dl className="space-y-4 pt-3 border-t border-hairline">
              <div>
                <dt className="text-xs font-semibold text-accent">Core Strength</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink">
                  {localSummary.coreStrength}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-ink">A Pattern Worth Exploring</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink">
                  {localSummary.patternWorthExploring}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-danger">A Potential Blind Spot</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink">
                  {localSummary.potentialBlindSpot}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-ink-muted">
                  Suggested Focus for Your Next Date
                </dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink">
                  {localSummary.nextRecommendedTopic}
                </dd>
              </div>
            </dl>
          </section>

          {/* Opt-In Gemini Pattern Insights */}
          <section className="animate-editorial-up stagger-4 rounded-3xl border border-hairline bg-paper-soft/85 p-6 sm:p-7 paper-shadow space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-medium text-ink-muted">
                  <Sparkles className="h-3.5 w-3.5 text-accent-strong" aria-hidden="true" />
                  <span>Optional External AI Synthesis (Gemini)</span>
                </div>
                <h2 className="mt-1 font-serif text-2xl font-normal text-ink">
                  AI Pattern Insights
                </h2>
              </div>

              <button
                type="button"
                onClick={handleGenerateInsights}
                disabled={isAnalyzing || !preferences.allowBlueprintAi || !hasEnoughEvidenceForAi}
                className="button button-primary shrink-0 text-xs whitespace-nowrap"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    <span>Synthesizing...</span>
                  </>
                ) : (
                  <span>
                    {blueprint.aiSummary ? 'Refresh AI Insights' : 'Synthesize with Gemini'}
                  </span>
                )}
              </button>
            </div>

            {/* Transparent Opt-In Consent Toggle */}
            <div className="rounded-2xl border border-hairline bg-paper-card p-4 space-y-2.5">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preferences.allowBlueprintAi}
                  onChange={(e) => {
                    onUpdatePreferences({ allowBlueprintAi: e.target.checked });
                    setAiError('');
                  }}
                  className="mt-1 h-4 w-4 rounded accent-accent"
                />
                <span className="text-xs leading-relaxed text-ink">
                  <strong>Opt in to Blueprint AI synthesis:</strong> Allow TwoTable to send only
                  anonymized spectrum numbers, bookmarked theme counts, and reflection mood/tag
                  counts to Gemini when I click Synthesize. Connection names are always stripped,
                  and free-text private notes remain excluded unless separately enabled in Privacy
                  settings.
                </span>
              </label>
            </div>

            {aiError && (
              <p
                role="alert"
                className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-xs text-danger-strong"
              >
                {aiError}
              </p>
            )}

            {blueprint.aiSummary ? (
              <div className="space-y-4 pt-3 border-t border-hairline animate-card-deal">
                <p className="text-[11px] text-ink-muted">{blueprint.aiSummary.evidenceNote}</p>
                <dl className="space-y-4">
                  <div>
                    <dt className="text-xs font-semibold text-accent">Core Strength</dt>
                    <dd className="mt-1 text-sm leading-relaxed text-ink">
                      {blueprint.aiSummary.coreStrength}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-ink">
                      A Pattern Worth Exploring
                    </dt>
                    <dd className="mt-1 text-sm leading-relaxed text-ink">
                      {blueprint.aiSummary.patternWorthExploring}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-danger">A Potential Blind Spot</dt>
                    <dd className="mt-1 text-sm leading-relaxed text-ink">
                      {blueprint.aiSummary.potentialBlindSpot}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-semibold text-ink-muted">
                      Suggested Focus for Your Next Date
                    </dt>
                    <dd className="mt-1 text-sm leading-relaxed text-ink">
                      {blueprint.aiSummary.nextRecommendedTopic}
                    </dd>
                  </div>
                </dl>
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-ink-muted">
                {!hasEnoughEvidenceForAi
                  ? 'Evidence is still sparse. Record at least 2 scenario stances or 2 private reflections before requesting Gemini synthesis.'
                  : preferences.allowBlueprintAi
                    ? 'Ready when you are—tap "Synthesize with Gemini" for an exploratory reflection grounded strictly in your recorded choices.'
                    : 'Opt in above if you would like Gemini to synthesize these patterns, or rely solely on the on-device Local Pattern Summary.'}
              </p>
            )}

            <div className="pt-3 border-t border-hairline flex items-start gap-2 text-[11px] text-ink-muted leading-relaxed">
              <ShieldCheck className="h-4 w-4 shrink-0 text-accent mt-0.5" aria-hidden="true" />
              <p>
                TwoTable supports self-reflection—it is not a psychological assessment, therapy
                service, or compatibility predictor. Your Private Vault remains local on this device
                and strictly separate from any future matchmaking features.
              </p>
            </div>
          </section>
        </div>
      </div>

      {/* Subtle Vault Separation Footer Note */}
      <div className="flex items-center gap-2 text-xs text-ink-subtle pt-2">
        <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>
          Private Vault architecture: your reflections and history stay local on this browser and
          never construct partner profiles.
        </span>
      </div>
    </div>
  );
}
