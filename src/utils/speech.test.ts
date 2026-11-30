import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPromptScript } from './speech.ts';

const answer = (author: string, text: string) => ({
  id: 1,
  author,
  anonymous: author === 'Anonymous',
  text,
  createdAt: '2026-11-28T00:00:00.000Z',
  composeMs: 0,
  keystrokes: 0,
  spokenMs: 0,
  inputMethod: 'typed' as const,
});

test('reads the prompt, then every answer with its author, in order', () => {
  const script = buildPromptScript({
    author: 'Tester',
    text: ' What made you smile? ',
    answers: [answer('Anonymous', 'A kind stranger.'), answer('Alice', 'My dog.')],
  });
  assert.deepEqual(
    script.map((s) => s.text),
    ['Tester asks: What made you smile?', 'Anonymous answered: A kind stranger.', 'Alice answered: My dog.'],
  );
});

test('says when there are no answers yet', () => {
  const script = buildPromptScript({ author: 'TwoTable', text: 'Hello?', answers: [] });
  assert.deepEqual(script.map((s) => s.text), ['TwoTable asks: Hello?', 'No answers yet.']);
});

test('never reveals anything for anonymous posts beyond "Anonymous"', () => {
  const script = buildPromptScript({ author: '', text: 'Q', answers: [answer('', 'A')] });
  assert.equal(script[0].text, 'Anonymous asks: Q');
  assert.equal(script[1].text, 'Anonymous answered: A');
});
