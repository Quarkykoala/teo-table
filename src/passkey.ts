/** Passkeys in the browser: create one to join with an invite, or use one to sign in. */

import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { beginJoin, beginSignIn, beginTrialJoin, finishJoin, finishSignIn } from './api';
import type { JoinResult, WallUser } from './types';

export function passkeysSupported(): boolean {
  return browserSupportsWebAuthn();
}

/** Plain words for what went wrong with the device prompt. Null means the person cancelled. */
function deviceError(error: unknown, action: 'create' | 'use'): Error | null {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return null;
  }
  if (name === 'InvalidStateError') {
    return new Error('This device already has a TwoTable passkey. Use Sign in instead.');
  }
  if (name === 'SecurityError') {
    return new Error('Passkeys only work on the real TwoTable address over https.');
  }
  return new Error(
    action === 'create'
      ? 'Your device could not create a passkey. Try another browser or device.'
      : 'Your device could not use a passkey. Try another browser or device.',
  );
}

export class PasskeyCancelled extends Error {
  constructor() {
    super('Cancelled.');
    this.name = 'PasskeyCancelled';
  }
}

export async function joinWithPasskey(inviteCode: string, displayName: string): Promise<JoinResult> {
  const { ceremonyId, options } = await beginJoin(inviteCode, displayName);
  let response: unknown;
  try {
    response = await startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON });
  } catch (error) {
    throw deviceError(error, 'create') ?? new PasskeyCancelled();
  }
  return finishJoin(ceremonyId, response);
}

export async function joinWithTrialToken(trialToken: string, displayName?: string): Promise<JoinResult> {
  const { ceremonyId, options } = await beginTrialJoin(trialToken, displayName);
  let response: unknown;
  try {
    response = await startRegistration({ optionsJSON: options as PublicKeyCredentialCreationOptionsJSON });
  } catch (error) {
    throw deviceError(error, 'create') ?? new PasskeyCancelled();
  }
  return finishJoin(ceremonyId, response);
}

export async function signInWithPasskey(): Promise<WallUser> {
  const { ceremonyId, options } = await beginSignIn();
  let response: unknown;
  try {
    response = await startAuthentication({ optionsJSON: options as PublicKeyCredentialRequestOptionsJSON });
  } catch (error) {
    throw deviceError(error, 'use') ?? new PasskeyCancelled();
  }
  return finishSignIn(ceremonyId, response);
}
