/** /signup — self-serve signup: verify an email address, pick a name, and create a passkey. */

import { KeyRound, Mail } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, errorMessage, getSignupStatus, startEmailSignup, verifySignupEmail } from '../api';
import { PasskeyCancelled, joinWithSignupToken, passkeysSupported } from '../passkey';
import type { WallUser } from '../types';
import { CodeEntry } from './CodeEntry';
import { SketchHero } from './SketchHero';

const MAX_NAME_LENGTH = 40;

type Step = 'loading' | 'disabled' | 'email' | 'verify' | 'passkey';

interface SignupPageProps {
  me: WallUser | null;
  onJoined: (user: WallUser) => void;
}

function readMagicToken(): string | null {
  const token = new URLSearchParams(window.location.search).get('token');
  return token && token.trim().length > 0 ? token.trim() : null;
}

export function SignupPage({ me, onJoined }: SignupPageProps) {
  const [step, setStep] = useState<Step>('loading');
  const [email, setEmail] = useState('');
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [signupToken, setSignupToken] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const magicToken = readMagicToken();

    getSignupStatus()
      .then(async (status) => {
        if (cancelled) {
          return;
        }
        if (!status.enabled) {
          setStep('disabled');
          return;
        }
        if (magicToken) {
          try {
            const verified = await verifySignupEmail({ token: magicToken });
            if (!cancelled) {
              setSignupToken(verified.signupToken);
              setStep('passkey');
              window.history.replaceState(null, '', '/signup');
            }
          } catch (err) {
            if (!cancelled) {
              if (err instanceof ApiError && err.status === 503) {
                setStep('disabled');
              } else {
                setError(errorMessage(err));
                setStep('email');
              }
            }
          }
          return;
        }
        setStep('email');
      })
      .catch(() => {
        if (!cancelled) {
          setStep('email');
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleStartEmail = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = email.trim();
    if (trimmed.length === 0) {
      setError('Enter your email address.');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const result = await startEmailSignup(trimmed);
      setVerificationId(result.verificationId);
      setCode('');
      setStep('verify');
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setStep('disabled');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResend = async (): Promise<void> => {
    if (busy || email.trim().length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const result = await startEmailSignup(email.trim());
      setVerificationId(result.verificationId);
      setCode('');
      setInfo('Sent a fresh 6-digit code. Check your inbox.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setStep('disabled');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyCode = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const cleaned = code.trim().replace(/[\s-]/g, '');
    if (!/^\d{6}$/.test(cleaned)) {
      setError('Enter the 6-digit verification code from your email.');
      return;
    }
    if (!verificationId) {
      setError('Request a new verification code first.');
      setStep('email');
      return;
    }
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const verified = await verifySignupEmail({ verificationId, code: cleaned });
      setSignupToken(verified.signupToken);
      setStep('passkey');
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setStep('disabled');
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePasskey = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError('Type the name people will see.');
      return;
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      setError(`Keep your name under ${MAX_NAME_LENGTH} characters.`);
      return;
    }
    if (!signupToken) {
      setError('Your email verification expired. Please verify your email again.');
      setStep('email');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onJoined(await joinWithSignupToken(signupToken, trimmed));
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setStep('disabled');
      } else {
        setError(err instanceof PasskeyCancelled ? null : errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  if (me?.signedIn) {
    return (
      <div className="wall-column">
        <div className="state-note">
          You are already a member{me.displayName ? `, ${me.displayName}` : ''}.{' '}
          <a href="/#/">Go to the wall</a>.
        </div>
      </div>
    );
  }

  return (
    <SketchHero labelledBy="signup-headline">
      <p className="wall-kicker animate-editorial-up stagger-1">Join TwoTable</p>
      <h1 className="wall-headline animate-editorial-up stagger-2" id="signup-headline">
        Pull up a chair—<em>write in your own words.</em>
      </h1>
      <p className="wall-lede animate-editorial-up stagger-3">
        Verify your email and create a passkey to start answering prompts right away. Your email
        stays private and is never shown on the wall.
      </p>

      {step === 'loading' ? (
        <div className="state-note" role="status">
          Checking signup availability…
        </div>
      ) : null}

      {step === 'disabled' ? (
        <section className="box animate-editorial-up stagger-4" aria-labelledby="signup-paused-heading">
          <h2 className="box-head" id="signup-paused-heading">
            Self-serve signup is temporarily paused
          </h2>
          <div className="box-body">
            <p className="help-text">
              We&rsquo;ve temporarily switched new signups to invite-only while we keep the wall
              calm. If a member gave you an invite code, you can still redeem it below — or{' '}
              <a className="hero-inline-link" href="/#/">
                keep reading the wall
              </a>
              .
            </p>
            <CodeEntry />
          </div>
        </section>
      ) : null}

      {step === 'email' ? (
        <section className="box animate-editorial-up stagger-4" aria-labelledby="signup-email-heading">
          <h2 className="box-head" id="signup-email-heading">
            Step 1 of 2 — Verify your email
          </h2>
          <form className="box-body" onSubmit={handleStartEmail} noValidate>
            <label className="field-label" htmlFor="signup-email-input">
              Email address
            </label>
            <input
              id="signup-email-input"
              className="wall-input"
              type="email"
              value={email}
              autoComplete="email"
              placeholder="you@example.com"
              disabled={busy}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) {
                  setError(null);
                }
              }}
            />
            <p className="help-text join-help">
              We&rsquo;ll send a 6-digit code and a sign-up link. Disposable email addresses are not
              accepted.
            </p>
            <div className="form-row form-row-end">
              <button type="submit" className="button-primary" disabled={busy}>
                <Mail className="button-icon" aria-hidden="true" />
                {busy ? 'Sending code…' : 'Send verification code'}
              </button>
            </div>
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        </section>
      ) : null}

      {step === 'verify' ? (
        <section className="box animate-editorial-up stagger-4" aria-labelledby="signup-code-heading">
          <h2 className="box-head" id="signup-code-heading">
            Step 1 of 2 — Check your email
          </h2>
          <form className="box-body" onSubmit={handleVerifyCode} noValidate>
            <p className="help-text">
              Enter the 6-digit code we sent to <strong>{email.trim()}</strong>, or open the link in
              that email.
            </p>
            <label className="field-label" htmlFor="signup-code-input">
              6-digit verification code
            </label>
            <input
              id="signup-code-input"
              className="wall-input signup-code-input"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="123456"
              value={code}
              disabled={busy}
              onChange={(event) => {
                setCode(event.target.value);
                if (error) {
                  setError(null);
                }
              }}
            />
            <div className="form-row">
              <div className="signup-secondary-actions">
                <button
                  type="button"
                  className="link-button"
                  disabled={busy}
                  onClick={() => void handleResend()}
                >
                  Resend code
                </button>
                <button
                  type="button"
                  className="link-button"
                  disabled={busy}
                  onClick={() => {
                    setStep('email');
                    setError(null);
                    setInfo(null);
                  }}
                >
                  Change email
                </button>
              </div>
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Verifying…' : 'Verify email'}
              </button>
            </div>
            {info ? (
              <p className="form-note" role="status">
                {info}
              </p>
            ) : null}
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        </section>
      ) : null}

      {step === 'passkey' && !passkeysSupported() ? (
        <div className="state-note state-error" role="alert">
          <p>
            This browser cannot create passkeys. Open this page in an up-to-date Safari, Chrome,
            Edge or Firefox, on your phone or computer.
          </p>
        </div>
      ) : null}

      {step === 'passkey' && passkeysSupported() ? (
        <section className="box animate-editorial-up stagger-4" aria-labelledby="signup-passkey-heading">
          <h2 className="box-head" id="signup-passkey-heading">
            Step 2 of 2 — Name &amp; passkey
          </h2>
          <form className="box-body" onSubmit={handleCreatePasskey} noValidate>
            <label className="field-label" htmlFor="signup-name-input">
              Your name on the wall
            </label>
            <input
              id="signup-name-input"
              className="wall-input"
              type="text"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              autoComplete="nickname"
              placeholder="First name or a nickname"
              disabled={busy}
              onChange={(event) => {
                setName(event.target.value);
                if (error) {
                  setError(null);
                }
              }}
            />
            <p className="help-text join-help">
              No password. Your phone or computer saves a passkey and unlocks it with your face,
              fingerprint or screen lock. You can still post anonymously any time.
            </p>
            <div className="form-row form-row-end">
              <button type="submit" className="button-primary" disabled={busy}>
                <KeyRound className="button-icon" aria-hidden="true" />
                {busy ? 'Waiting for your device…' : 'Create passkey and join'}
              </button>
            </div>
            {error ? (
              <p className="form-error" role="alert">
                {error}
              </p>
            ) : null}
          </form>
        </section>
      ) : null}
    </SketchHero>
  );
}
