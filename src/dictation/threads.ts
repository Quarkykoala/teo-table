/**
 * Thread count selection for the TinyASR WASM engine. Threads require cross-origin
 * isolation and must stay off on iOS to avoid shared-memory OOM crashes.
 */

export interface ChooseThreadsOptions {
  isolated: boolean;
  hardwareConcurrency: number;
  isIOS: boolean;
}

export function isIOSDevice(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

export function chooseThreads({ isolated, hardwareConcurrency, isIOS }: ChooseThreadsOptions): number {
  if (!isolated || isIOS) {
    return 1;
  }
  const cores = Number.isFinite(hardwareConcurrency) ? hardwareConcurrency : 1;
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

export function detectThreads(): number {
  const isolated = typeof globalThis.crossOriginIsolated === 'boolean' && globalThis.crossOriginIsolated;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const maxTouchPoints = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0;
  const hardwareConcurrency = typeof navigator !== 'undefined' ? (navigator.hardwareConcurrency ?? 1) : 1;
  return chooseThreads({
    isolated,
    hardwareConcurrency,
    isIOS: isIOSDevice(ua, maxTouchPoints),
  });
}
