/** The two ticks everyone gives before taking part: 18 or older, and the terms (spec 008). */

import { MINIMUM_AGE } from '../legal';

export const AGREEMENT_MISSING = 'Tick both boxes to continue.';

interface AgreementFieldsProps {
  idPrefix: string;
  adult: boolean;
  acceptTerms: boolean;
  onAdultChange: (value: boolean) => void;
  onAcceptTermsChange: (value: boolean) => void;
  /** Shown under the boxes; also marks whichever box is still empty as invalid. */
  error?: string | null;
  disabled?: boolean;
}

export function AgreementFields({
  idPrefix,
  adult,
  acceptTerms,
  onAdultChange,
  onAcceptTermsChange,
  error = null,
  disabled = false,
}: AgreementFieldsProps) {
  const errorId = `${idPrefix}-agreement-error`;
  const invalid = (ticked: boolean) =>
    error && !ticked ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
  return (
    <div className="agreement-fields">
      <label className="checkbox-label agreement-label" htmlFor={`${idPrefix}-adult`}>
        <input
          id={`${idPrefix}-adult`}
          type="checkbox"
          checked={adult}
          required
          disabled={disabled}
          onChange={(event) => onAdultChange(event.target.checked)}
          {...invalid(adult)}
        />
        <span>I am {MINIMUM_AGE} or older.</span>
      </label>
      <label className="checkbox-label agreement-label" htmlFor={`${idPrefix}-terms`}>
        <input
          id={`${idPrefix}-terms`}
          type="checkbox"
          checked={acceptTerms}
          required
          disabled={disabled}
          onChange={(event) => onAcceptTermsChange(event.target.checked)}
          {...invalid(acceptTerms)}
        />
        <span>
          I agree to the{' '}
          <a className="text-link" href="/terms" target="_blank" rel="noreferrer">
            Terms
          </a>{' '}
          and have read the{' '}
          <a className="text-link" href="/privacy" target="_blank" rel="noreferrer">
            Privacy notice
          </a>
          .
        </span>
      </label>
      {error ? (
        <p id={errorId} className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
