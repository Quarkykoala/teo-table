import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormField, buildDescribedBy, getFormFieldIds } from './FormField.tsx';

test('getFormFieldIds produces deterministic input, help, and error IDs', () => {
  assert.deepEqual(getFormFieldIds('join-name-input'), {
    inputId: 'join-name-input',
    helpId: 'join-name-input-help',
    errorId: 'join-name-input-error',
  });
});

test('buildDescribedBy joins present IDs and returns undefined when empty', () => {
  assert.equal(buildDescribedBy([null, undefined, false, '']), undefined);
  assert.equal(buildDescribedBy(['a-error', 'a-help']), 'a-error a-help');
});

test('FormField links label, required ARIA attributes, helper text, and error alert', () => {
  const html = renderToStaticMarkup(
    createElement(FormField, {
      id: 'join-name-input',
      label: 'Your name on the wall',
      value: '',
      onChange: () => {},
      required: true,
      showRequiredIndicator: true,
      helperText: 'No password needed.',
      error: 'Type the name people will see.',
    }),
  );

  assert.match(html, /<label[^>]*for="join-name-input"/);
  assert.match(html, /<input[^>]*id="join-name-input"/);
  assert.match(html, /required=""/);
  assert.match(html, /aria-required="true"/);
  assert.match(html, /aria-invalid="true"/);
  assert.match(html, /aria-describedby="join-name-input-error join-name-input-help"/);
  assert.match(html, /<p id="join-name-input-error"[^>]*role="alert"[^>]*>Type the name people will see\.<\/p>/);
  assert.match(html, /<p id="join-name-input-help"[^>]*>No password needed\.<\/p>/);
  // Error must appear directly after the input and before helper text.
  assert.ok(html.indexOf('join-name-input-error') < html.indexOf('join-name-input-help'));
});

test('FormField supports textarea mode and omits aria-invalid when valid', () => {
  const html = renderToStaticMarkup(
    createElement(FormField, {
      id: 'bio-input',
      as: 'textarea',
      label: 'Bio',
      value: 'Hello',
      onChange: () => {},
      rows: 4,
      helperText: 'Keep it brief.',
    }),
  );

  assert.match(html, /<textarea[^>]*id="bio-input"/);
  assert.match(html, /class="wall-textarea"/);
  assert.match(html, /aria-describedby="bio-input-help"/);
  assert.doesNotMatch(html, /aria-invalid=/);
  assert.doesNotMatch(html, /role="alert"/);
});
