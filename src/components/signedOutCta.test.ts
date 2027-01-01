import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer, type ViteDevServer } from 'vite';
import { CodeEntry } from './CodeEntry.tsx';
import type { PromptCard as PromptCardComponent } from './PromptCard.tsx';
import type { WallPrompt } from '../types.ts';

const samplePrompt: WallPrompt = {
  id: 42,
  text: 'What small habit quietly improved your week?',
  author: 'Maya',
  anonymous: false,
  keystrokes: 46,
  composeMs: 12000,
  spokenMs: 0,
  inputMethod: 'typed',
  createdAt: '2026-12-10T18:00:00.000Z',
  lastActivityAt: '2026-12-10T18:00:00.000Z',
  answerCount: 1,
  answers: [
    {
      id: 101,
      text: 'Leaving my phone in the kitchen before bed.',
      author: 'Sam',
      anonymous: false,
      keystrokes: 43,
      composeMs: 9000,
      spokenMs: 0,
      inputMethod: 'typed',
      createdAt: '2026-12-10T19:00:00.000Z',
    },
  ],
};

test('two mounted CodeEntry forms generate distinct matching label htmlFor and input id attributes', () => {
  const html = renderToStaticMarkup(
    createElement(
      'div',
      null,
      createElement(CodeEntry, { onNavigate: () => {} }),
      createElement(CodeEntry, { onNavigate: () => {} }),
    ),
  );

  const labelFors = Array.from(html.matchAll(/<label[^>]*for="([^"]+)"/g), (m) => m[1]);
  const inputIds = Array.from(html.matchAll(/<input[^>]*id="([^"]+)"/g), (m) => m[1]);

  assert.equal(labelFors.length, 2);
  assert.equal(inputIds.length, 2);
  assert.deepEqual(labelFors, inputIds);
  assert.notEqual(inputIds[0], inputIds[1]);
});

describe('PromptCard signed-out CTA rendering', () => {
  let vite: ViteDevServer;
  let PromptCard: typeof PromptCardComponent;

  before(async () => {
    vite = await createServer({
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const mod = await vite.ssrLoadModule('/src/components/PromptCard.tsx');
    PromptCard = mod.PromptCard as typeof PromptCardComponent;
  });

  after(async () => {
    await vite.close();
  });

  test('only today’s shared prompt is highlighted and scheduled posts have no fabricated writing time', () => {
    const render = (today: boolean) => renderToStaticMarkup(createElement(PromptCard, {
      prompt: { ...samplePrompt, scheduled: true, composeMs: 0 },
      today,
      signedIn: false,
      onAnswerPosted: () => {},
      onHidden: () => {},
    }));
    const today = render(true);
    const earlier = render(false);
    assert.match(today, /Today’s prompt/);
    assert.match(earlier, /Daily prompt/);
    assert.doesNotMatch(earlier, /Today’s prompt/);
    for (const card of [today, earlier]) {
      assert.doesNotMatch(card.split('class="prompt-text"')[0], /written in/);
      assert.match(card, /written in/, 'the member’s answer keeps its writing time');
    }
  });

  test('signed-out PromptCard renders "Answer this prompt" trigger when onRequestJoin is provided', () => {
    const html = renderToStaticMarkup(
      createElement(PromptCard, {
        prompt: samplePrompt,
        signedIn: false,
        onAnswerPosted: () => {},
        onHidden: () => {},
        onRequestJoin: () => {},
      }),
    );

    assert.match(html, /class="prompt-actions"/);
    assert.match(html, /Answer this prompt/);
    assert.doesNotMatch(html, /answer-composer/);
    assert.doesNotMatch(html, /report-link/);
  });

  test('PromptCard suppresses signed-out trigger when onRequestJoin is omitted (auth loading)', () => {
    const html = renderToStaticMarkup(
      createElement(PromptCard, {
        prompt: samplePrompt,
        signedIn: false,
        onAnswerPosted: () => {},
        onHidden: () => {},
      }),
    );

    assert.doesNotMatch(html, /Answer this prompt/);
    assert.doesNotMatch(html, /answer-composer/);
  });

  test('signed-in PromptCard hides "Answer this prompt" and renders ReportLink and AnswerComposer', () => {
    const html = renderToStaticMarkup(
      createElement(PromptCard, {
        prompt: samplePrompt,
        signedIn: true,
        onAnswerPosted: () => {},
        onHidden: () => {},
        onRequestJoin: () => {},
      }),
    );

    assert.doesNotMatch(html, /Answer this prompt/);
    assert.match(html, /report-link/);
    assert.match(html, /answer-composer/);
  });
});
