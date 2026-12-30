/** Asks members who joined before the terms, or before a change to them, to confirm (spec 008). */

import { useState } from 'react';
import type { FormEvent } from 'react';
import { acceptAgreement, errorMessage } from '../api';
import type { WallUser } from '../types';
import { AGREEMENT_MISSING, AgreementFields } from './AgreementFields';

interface AgreementCardProps {
  onAgreed: (user: WallUser) => void;
}

export function AgreementCard({ onAgreed }: AgreementCardProps) {
  const [adult, setAdult] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (saving) {
      return;
    }
    if (!adult || !acceptTerms) {
      setError(AGREEMENT_MISSING);
      document.getElementById(adult ? 'member-terms' : 'member-adult')?.focus();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onAgreed(await acceptAgreement());
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <section className="box agreement-card" aria-labelledby="agreement-heading">
      <h2 className="box-head" id="agreement-heading">
        Before you carry on
      </h2>
      <form className="box-body" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <p className="help-text">
          TwoTable is for adults. Confirm these two things to post, take a table or send invites. You can keep
          reading either way.
        </p>
        <AgreementFields
          idPrefix="member"
          adult={adult}
          acceptTerms={acceptTerms}
          disabled={saving}
          error={error}
          onAdultChange={(value) => {
            setAdult(value);
            setError(null);
          }}
          onAcceptTermsChange={(value) => {
            setAcceptTerms(value);
            setError(null);
          }}
        />
        <div className="form-row form-row-end">
          <button type="submit" className="button-primary" disabled={saving}>
            {saving ? 'Saving…' : 'Confirm'}
          </button>
        </div>
        <p className="help-text agreement-leave">
          Under 18, or don’t agree? You can{' '}
          <a className="text-link" href="/#/me">
            delete your account under My posts
          </a>
          .
        </p>
      </form>
    </section>
  );
}
