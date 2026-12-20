/** Lightweight passkey helpers that avoid pulling @simplewebauthn/browser into initial bundles. */

export function passkeysSupported(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    globalThis.PublicKeyCredential !== undefined &&
    typeof globalThis.PublicKeyCredential === 'function'
  );
}

export function isPasskeyCancelled(error: unknown): boolean {
  return error instanceof Error && error.name === 'PasskeyCancelled';
}
