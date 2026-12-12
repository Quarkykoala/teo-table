/** Unit tests for the root ErrorBoundary fallback behavior. */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary } from './ErrorBoundary.tsx';

describe('ErrorBoundary', () => {
  test('renders children normally when no error has occurred', () => {
    const html = renderToStaticMarkup(
      createElement(ErrorBoundary, null, createElement('p', null, 'Wall content')),
    );
    assert.equal(html, '<p>Wall content</p>');
  });

  test('getDerivedStateFromError transitions to error state', () => {
    assert.deepEqual(ErrorBoundary.getDerivedStateFromError(new Error('boom')), {
      hasError: true,
    });
  });

  test('renders accessible fallback with role="alert", reload button, and link to /#/', () => {
    const instance = new ErrorBoundary({ children: createElement('div') });
    instance.state = ErrorBoundary.getDerivedStateFromError(new Error('boom'));
    const fallback = instance.render();
    const html = renderToStaticMarkup(fallback as React.ReactElement);

    assert.match(html, /role="alert"/);
    assert.match(html, /<button[^>]*>Reload page<\/button>/);
    assert.match(html, /<a[^>]*href="\/#\/"[^>]*>Go to the wall<\/a>/);
  });
});
