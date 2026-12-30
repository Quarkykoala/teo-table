/**
 * A stand-in for real WebAuthn, for tests only. A "browser response" is `{ id, challenge }`:
 * it verifies when it echoes the challenge the server issued (and, for sign-in, names the
 * stored credential). Everything around the ceremony — invites, sessions, bans — is real.
 */

import type { PasskeyService } from './passkeys.ts';

export interface FakePasskeyResponse {
  id: string;
  challenge: string;
}

export function fakePasskeys(): PasskeyService {
  let counter = 0;
  const nextChallenge = (kind: string): string => {
    counter += 1;
    return `${kind}-challenge-${counter}`;
  };

  const echoes = (response: unknown, challenge: string): response is FakePasskeyResponse =>
    typeof response === 'object' &&
    response !== null &&
    (response as FakePasskeyResponse).challenge === challenge &&
    typeof (response as FakePasskeyResponse).id === 'string';

  return {
    async registrationOptions({ excludeCredentials }) {
      const challenge = nextChallenge('register');
      return { options: { challenge, excludeCredentials: excludeCredentials ?? [] }, challenge };
    },
    async verifyRegistration({ response, challenge }) {
      if (!echoes(response, challenge)) {
        return null;
      }
      return { id: response.id, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] };
    },
    async authenticationOptions({ allowCredentials }) {
      const challenge = nextChallenge('signin');
      return { options: { challenge, allowCredentials: allowCredentials ?? [] }, challenge };
    },
    async verifyAuthentication({ response, challenge, credential }) {
      if (!echoes(response, challenge) || response.id !== credential.id) {
        return null;
      }
      return { newCounter: credential.counter + 1 };
    },
  };
}

/** What a browser holding the passkey would send back for these options. */
export function fakeResponse(credentialId: string, options: unknown): FakePasskeyResponse {
  const challenge = (options as { challenge?: unknown })?.challenge;
  return { id: credentialId, challenge: typeof challenge === 'string' ? challenge : '' };
}

let joinCount = 0;

export interface JoinedMember {
  /** `tt_session=…`, ready for a Cookie header. */
  cookie: string;
  credentialId: string;
}

/** Joins a test server with an invite code and a fake passkey, the way the browser would. */
export async function joinWithInvite(
  baseUrl: string,
  inviteCode: string,
  displayName: string,
  extraCookie?: string,
): Promise<JoinedMember> {
  joinCount += 1;
  const credentialId = `fake-credential-${joinCount}-${Math.random().toString(36).slice(2)}`;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (extraCookie) {
    headers.cookie = extraCookie;
  }
  const started = await fetch(`${baseUrl}/api/auth/register/options`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ inviteCode, displayName, adult: true, acceptTerms: true }),
  });
  if (started.status !== 200) {
    throw new Error(`register/options ${started.status}: ${await started.text()}`);
  }
  const { ceremonyId, options } = (await started.json()) as { ceremonyId: string; options: unknown };
  const finished = await fetch(`${baseUrl}/api/auth/register/verify`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ceremonyId, response: fakeResponse(credentialId, options) }),
  });
  if (finished.status !== 201) {
    throw new Error(`register/verify ${finished.status}: ${await finished.text()}`);
  }
  const cookie = (finished.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  return { cookie, credentialId };
}
