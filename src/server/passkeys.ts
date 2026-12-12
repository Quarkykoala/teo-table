/**
 * The WebAuthn ceremony, behind a small interface so the routes can be tested without a real
 * authenticator. The default implementation is SimpleWebAuthn.
 */

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransportFuture,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';

export const RP_NAME = 'TwoTable';

export interface RelyingParty {
  rpID: string;
  origin: string;
}

export interface Ceremony {
  /** Sent to the browser as-is. */
  options: unknown;
  challenge: string;
}

export interface NewCredential {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
}

export interface CredentialDescriptor {
  id: string;
  transports?: string[];
}

export interface PasskeyService {
  registrationOptions(
    input: RelyingParty & {
      userId: string;
      userName: string;
      excludeCredentials?: CredentialDescriptor[];
    },
  ): Promise<Ceremony>;
  verifyRegistration(input: RelyingParty & { response: unknown; challenge: string }): Promise<NewCredential | null>;
  authenticationOptions(
    input: RelyingParty & { allowCredentials?: CredentialDescriptor[] },
  ): Promise<Ceremony>;
  verifyAuthentication(
    input: RelyingParty & {
      response: unknown;
      challenge: string;
      credential: NewCredential;
    },
  ): Promise<{ newCounter: number } | null>;
}

/** The credential id a browser response claims to be, before any verification. */
export function credentialIdOf(response: unknown): string | null {
  if (typeof response === 'object' && response !== null && 'id' in response) {
    const id = (response as { id: unknown }).id;
    if (typeof id === 'string' && id.length > 0 && id.length <= 1024) {
      return id;
    }
  }
  return null;
}

export const simpleWebAuthnPasskeys: PasskeyService = {
  async registrationOptions({ rpID, userId, userName, excludeCredentials }) {
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userID: new TextEncoder().encode(userId),
      userName,
      userDisplayName: userName,
      attestationType: 'none',
      excludeCredentials: excludeCredentials?.map((cred) => ({
        id: cred.id,
        transports: cred.transports as AuthenticatorTransportFuture[] | undefined,
      })),
      // Discoverable credentials, so signing in needs no username: tap the passkey and go.
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
    });
    return { options, challenge: options.challenge };
  },

  async verifyRegistration({ rpID, origin, response, challenge }) {
    try {
      const result = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: false,
      });
      if (!result.verified) {
        return null;
      }
      const { credential } = result.registrationInfo;
      return {
        id: credential.id,
        publicKey: credential.publicKey,
        counter: credential.counter,
        transports: credential.transports ?? [],
      };
    } catch {
      return null;
    }
  },

  async authenticationOptions({ rpID, allowCredentials }) {
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: allowCredentials?.map((cred) => ({
        id: cred.id,
        transports: cred.transports as AuthenticatorTransportFuture[] | undefined,
      })),
    });
    return { options, challenge: options.challenge };
  },

  async verifyAuthentication({ rpID, origin, response, challenge, credential }) {
    try {
      const result = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: false,
        credential: {
          id: credential.id,
          publicKey: new Uint8Array(credential.publicKey),
          counter: credential.counter,
          transports: credential.transports as AuthenticatorTransportFuture[],
        },
      });
      return result.verified ? { newCounter: result.authenticationInfo.newCounter } : null;
    } catch {
      return null;
    }
  },
};
