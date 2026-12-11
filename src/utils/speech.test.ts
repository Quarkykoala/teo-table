import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import {
  buildPromptScript,
  getActiveUtteranceCount,
  getSpeakingId,
  speak,
  stopSpeaking,
  subscribeSpeaking,
} from './speech.ts';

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

interface MockUtterance {
  text: string;
  rate: number;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
}

interface SpeechEnv {
  spoken: MockUtterance[];
  cancelCount: number;
  listeners: Map<string, Set<() => void>>;
  dispatchWindowEvent: (type: string) => void;
  restore: () => void;
}

function installMockSpeechEnv(): SpeechEnv {
  const spoken: MockUtterance[] = [];
  let cancelCount = 0;
  const listeners = new Map<string, Set<() => void>>();

  class FakeSpeechSynthesisUtterance implements MockUtterance {
    text: string;
    rate = 1;
    onend: (() => void) | null = null;
    onerror: ((event: { error: string }) => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }

  const fakeWindow = {
    speechSynthesis: {
      speak(utterance: MockUtterance) {
        spoken.push(utterance);
      },
      cancel() {
        cancelCount += 1;
      },
    },
    SpeechSynthesisUtterance: FakeSpeechSynthesisUtterance,
    addEventListener(type: string, handler: () => void) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(handler);
    },
    removeEventListener(type: string, handler: () => void) {
      listeners.get(type)?.delete(handler);
    },
  };

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevUtterance = (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
  (globalThis as Record<string, unknown>).window = fakeWindow;
  (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = FakeSpeechSynthesisUtterance;

  return {
    spoken,
    get cancelCount() {
      return cancelCount;
    },
    listeners,
    dispatchWindowEvent(type: string) {
      for (const handler of [...(listeners.get(type) ?? [])]) {
        handler();
      }
    },
    restore() {
      stopSpeaking();
      if (prevWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = prevWindow;
      }
      if (prevUtterance === undefined) {
        delete (globalThis as Record<string, unknown>).SpeechSynthesisUtterance;
      } else {
        (globalThis as Record<string, unknown>).SpeechSynthesisUtterance = prevUtterance;
      }
    },
  };
}

describe('speech playback lifecycle', () => {
  let env: SpeechEnv | null = null;

  afterEach(() => {
    env?.restore();
    env = null;
  });

  test('retains utterances during playback, releases them on end, and removes unload listeners', () => {
    env = installMockSpeechEnv();
    const states: Array<string | null> = [];
    const unsubscribe = subscribeSpeaking(() => states.push(getSpeakingId()));

    try {
      speak('prompt-1', [{ text: 'First.' }, { text: 'Second.' }]);

      assert.equal(getSpeakingId(), 'prompt-1');
      assert.equal(env.spoken.length, 2);
      assert.equal(env.spoken[0].rate, 0.95);
      assert.equal(env.spoken[1].rate, 0.95);
      assert.equal(getActiveUtteranceCount(), 2);
      assert.equal(env.listeners.get('pagehide')?.size, 1);
      assert.equal(env.listeners.get('beforeunload')?.size, 1);

      env.spoken[0].onend?.();
      assert.equal(getSpeakingId(), 'prompt-1');
      assert.equal(getActiveUtteranceCount(), 1);
      assert.equal(env.listeners.get('pagehide')?.size, 1);

      env.spoken[1].onend?.();
      assert.equal(getSpeakingId(), null);
      assert.equal(getActiveUtteranceCount(), 0);
      assert.equal(env.listeners.get('pagehide')?.size, 0);
      assert.equal(env.listeners.get('beforeunload')?.size, 0);
      assert.deepEqual(states, ['prompt-1', null]);
    } finally {
      unsubscribe();
    }
  });

  test('cancels queued utterances and resets state on early synthesis-failed error', () => {
    env = installMockSpeechEnv();
    speak('prompt-1', [{ text: 'First.' }, { text: 'Second.' }]);
    assert.equal(env.cancelCount, 1);
    assert.equal(getActiveUtteranceCount(), 2);

    env.spoken[0].onerror?.({ error: 'synthesis-failed' });

    assert.equal(env.cancelCount, 2);
    assert.equal(getSpeakingId(), null);
    assert.equal(getActiveUtteranceCount(), 0);
    assert.equal(env.listeners.get('pagehide')?.size, 0);
    assert.equal(env.listeners.get('beforeunload')?.size, 0);
  });

  test('cancels and resets state on active-session canceled and interrupted errors', () => {
    const currentEnv = installMockSpeechEnv();
    env = currentEnv;

    for (const errorType of ['canceled', 'interrupted']) {
      speak('prompt-1', [{ text: 'First.' }, { text: 'Second.' }]);
      const cancelsBefore = currentEnv.cancelCount;
      const activeFirst = currentEnv.spoken[currentEnv.spoken.length - 2];

      activeFirst.onerror?.({ error: errorType });

      assert.equal(currentEnv.cancelCount, cancelsBefore + 1);
      assert.equal(getSpeakingId(), null);
      assert.equal(getActiveUtteranceCount(), 0);
      assert.equal(currentEnv.listeners.get('pagehide')?.size, 0);
      assert.equal(currentEnv.listeners.get('beforeunload')?.size, 0);
    }
  });

  test('ignores stale canceled, interrupted, and onend events after rapidly switching cards', () => {
    env = installMockSpeechEnv();

    speak('prompt-1', [{ text: 'Card 1 Q' }, { text: 'Card 1 A' }]);
    const [card1First, card1Second] = env.spoken;

    speak('prompt-2', [{ text: 'Card 2 Q' }, { text: 'Card 2 A' }]);
    const cancelsAfterSwitch = env.cancelCount;
    assert.equal(getSpeakingId(), 'prompt-2');
    assert.equal(getActiveUtteranceCount(), 2);
    assert.equal(env.listeners.get('pagehide')?.size, 1);
    assert.equal(env.listeners.get('beforeunload')?.size, 1);

    // Late events from Card 1 must not cancel or reset Card 2.
    card1First.onerror?.({ error: 'canceled' });
    card1Second.onerror?.({ error: 'interrupted' });
    card1Second.onend?.();

    assert.equal(env.cancelCount, cancelsAfterSwitch);
    assert.equal(getSpeakingId(), 'prompt-2');
    assert.equal(getActiveUtteranceCount(), 2);
    assert.equal(env.listeners.get('pagehide')?.size, 1);
  });

  test('stops speech on pagehide and beforeunload and cleans up listeners', () => {
    const currentEnv = installMockSpeechEnv();
    env = currentEnv;

    for (const eventName of ['pagehide', 'beforeunload']) {
      speak('prompt-1', [{ text: 'First.' }, { text: 'Second.' }]);
      const cancelsBefore = currentEnv.cancelCount;

      currentEnv.dispatchWindowEvent(eventName);

      assert.equal(currentEnv.cancelCount, cancelsBefore + 1);
      assert.equal(getSpeakingId(), null);
      assert.equal(getActiveUtteranceCount(), 0);
      assert.equal(currentEnv.listeners.get('pagehide')?.size, 0);
      assert.equal(currentEnv.listeners.get('beforeunload')?.size, 0);
    }
  });

  test('returns early without attaching unload listeners when segments are empty or speech is unsupported', () => {
    env = installMockSpeechEnv();

    speak('prompt-empty', []);
    assert.equal(getSpeakingId(), null);
    assert.equal(env.cancelCount, 0);
    assert.equal(env.listeners.get('pagehide')?.size ?? 0, 0);
    assert.equal(env.listeners.get('beforeunload')?.size ?? 0, 0);

    env.restore();
    env = null;

    // Without window.speechSynthesis, speak() is a no-op.
    speak('prompt-no-window', [{ text: 'Hello' }]);
    assert.equal(getSpeakingId(), null);
    assert.equal(getActiveUtteranceCount(), 0);
  });
});
