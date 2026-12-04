/** Typed dictation errors and user-facing error messages. */

export type DictationErrorKind =
  | 'download'
  | 'stalled'
  | 'crash'
  | 'timeout'
  | 'decode'
  | 'unsupported';

export class DictationError extends Error {
  constructor(
    readonly kind: DictationErrorKind,
    message?: string,
  ) {
    super(message ?? kind);
    this.name = 'DictationError';
  }
}

export function dictationErrorMessage(error: unknown, crashes = 0): string {
  if (error instanceof DictationError) {
    switch (error.kind) {
      case 'download':
        return 'Couldn’t download the voice model. Check your connection and try again.';
      case 'stalled':
        return 'The voice model download stopped. Check your connection and try again.';
      case 'crash':
        return crashes >= 2
          ? 'Voice typing isn’t working on this device. Please type instead.'
          : 'Voice typing stopped unexpectedly on this device. Try again, or type instead.';
      case 'timeout':
        return 'Transcribing took too long. Try a shorter recording, or type instead.';
      case 'decode':
        return 'Couldn’t read the recording. Try again.';
      case 'unsupported':
        return 'Voice typing isn’t supported in this browser.';
    }
  }
  return 'Could not transcribe that. Try again, or type instead.';
}
