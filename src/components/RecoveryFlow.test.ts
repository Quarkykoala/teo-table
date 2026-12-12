import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RecoveryFlow } from './RecoveryFlow.tsx';

function withPublicKeyCredential(value: unknown, run: () => void): void {
  const globalRecord = globalThis as Record<string, unknown>;
  const hadKey = 'PublicKeyCredential' in globalRecord;
  const original = globalRecord.PublicKeyCredential;
  if (value === undefined) {
    delete globalRecord.PublicKeyCredential;
  } else {
    globalRecord.PublicKeyCredential = value;
  }
  try {
    run();
  } finally {
    if (!hadKey) {
      delete globalRecord.PublicKeyCredential;
    } else {
      globalRecord.PublicKeyCredential = original;
    }
  }
}

test('RecoveryFlow blocks Step 1 form and shows browser-support alert when passkeys are unsupported', () => {
  withPublicKeyCredential(undefined, () => {
    const html = renderToStaticMarkup(
      createElement(RecoveryFlow, {
        onRecovered: () => {},
        onCancel: () => {},
      }),
    );

    assert.match(html, /role="alert"[^>]*>This browser cannot create passkeys\./);
    assert.doesNotMatch(html, /<form/);
    assert.doesNotMatch(html, /recovery-code-input/);
    assert.match(html, />Cancel<\/button>/);
  });
});

test('RecoveryFlow renders Step 1 form when passkeys are supported', () => {
  withPublicKeyCredential(function PublicKeyCredential() {}, () => {
    const html = renderToStaticMarkup(
      createElement(RecoveryFlow, {
        onRecovered: () => {},
        onCancel: () => {},
      }),
    );

    assert.match(html, /<form/);
    assert.match(html, /id="recovery-name-input"/);
    assert.match(html, /id="recovery-code-input"/);
    assert.match(html, />Continue<\/button>/);
    assert.doesNotMatch(html, /This browser cannot create passkeys/);
  });
});
