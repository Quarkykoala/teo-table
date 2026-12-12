/** Scroll the signed-out join actions into view and move keyboard focus to the join flow. */

export interface ScrollableJoinContainer {
  scrollIntoView?: (options?: ScrollIntoViewOptions) => void;
  querySelector: (selector: string) => { focus: (options?: FocusOptions) => void } | null;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function scrollAndFocusJoinTarget(
  container: ScrollableJoinContainer | null,
  reducedMotion: boolean = prefersReducedMotion(),
): boolean {
  if (!container) {
    return false;
  }

  container.scrollIntoView?.({
    behavior: reducedMotion ? 'auto' : 'smooth',
    block: 'center',
  });

  const focusTarget =
    container.querySelector('input:not(:disabled)') ??
    container.querySelector('button:not(:disabled)');

  if (!focusTarget) {
    return false;
  }

  focusTarget.focus({ preventScroll: true });
  return true;
}
