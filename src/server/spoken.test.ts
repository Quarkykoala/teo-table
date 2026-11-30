import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, test } from 'node:test';
import { createDatabase, migrate } from './db.ts';
import { createAnswer, createPrompt, inputMethodOf, listWall } from './wall.ts';
import { creditedSpokenChars, validatePost } from './validation.ts';

const sentence = 'A stranger held the door for me and said good morning like they meant it.';

describe('spoken input validation', () => {
  test('dictated text with plausible speech time is accepted without keystrokes', () => {
    const result = validatePost(
      { text: sentence, keystrokes: 0, composeMs: 9000, spokenMs: 6000, spokenChars: sentence.length },
      'answer',
    );
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.value.spokenChars, sentence.length);
  });

  test('claimed dictation without enough speaking time is rejected', () => {
    // 74 chars needs ~1.5s of speech at the 25 chars/sec cap; 500ms is not plausible.
    const result = validatePost(
      { text: sentence, keystrokes: 0, composeMs: 900, spokenMs: 500, spokenChars: sentence.length },
      'answer',
    );
    assert.equal(result.ok, false);
  });

  test('typed edits and dictation add up', () => {
    const half = Math.ceil(sentence.length / 2);
    const result = validatePost(
      { text: sentence, keystrokes: 10, composeMs: 5000, spokenMs: 2000, spokenChars: half - 10 },
      'answer',
    );
    assert.equal(result.ok, true);
  });

  test('spoken fields are optional and must be non-negative integers', () => {
    assert.equal(validatePost({ text: 'hi', keystrokes: 2, composeMs: 10 }, 'prompt').ok, true);
    assert.equal(validatePost({ text: 'hi', keystrokes: 2, composeMs: 10, spokenMs: -1 }, 'prompt').ok, false);
    assert.equal(validatePost({ text: 'hi', keystrokes: 2, composeMs: 10, spokenChars: 1.5 }, 'prompt').ok, false);
  });

  test('credited dictation is capped by speaking time', () => {
    assert.equal(creditedSpokenChars(1000, 2000), 50);
    assert.equal(creditedSpokenChars(20, 60_000), 20);
  });
});

describe('input method', () => {
  test('typed, spoken and mixed', () => {
    assert.equal(inputMethodOf(0, 100), 'typed');
    assert.equal(inputMethodOf(60, 100), 'spoken');
    assert.equal(inputMethodOf(50, 100), 'spoken');
    assert.equal(inputMethodOf(20, 100), 'mixed');
  });

  test('the wall reports how each post was made', () => {
    const db = createDatabase(':memory:');
    db.prepare('INSERT INTO users (id, display_name, created_at) VALUES (?, ?, ?)').run('u1', 'Sam', 1);
    const prompt = createPrompt(
      db,
      { userId: 'u1', text: 'Typed question?', anonymous: false, composeMs: 4000, keystrokes: 15 },
      10,
    );
    createAnswer(
      db,
      {
        userId: 'u1',
        promptId: prompt.id,
        text: sentence,
        anonymous: true,
        composeMs: 9000,
        keystrokes: 0,
        spokenMs: 6000,
        spokenChars: sentence.length,
      },
      20,
    );
    const [wallPrompt] = listWall(db, { limit: 5 }).prompts;
    assert.equal(wallPrompt.inputMethod, 'typed');
    assert.equal(wallPrompt.answers[0].inputMethod, 'spoken');
    assert.equal(wallPrompt.answers[0].spokenMs, 6000);
    db.close();
  });
});

test('migrate adds spoken columns to a v1 database', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE prompts (id INTEGER PRIMARY KEY, user_id TEXT, text TEXT, anonymous INTEGER,
    compose_ms INTEGER, keystrokes INTEGER, created_at INTEGER)`);
  db.exec(`CREATE TABLE answers (id INTEGER PRIMARY KEY, prompt_id INTEGER, user_id TEXT, text TEXT,
    anonymous INTEGER, compose_ms INTEGER, keystrokes INTEGER, created_at INTEGER)`);
  migrate(db);
  migrate(db); // idempotent
  for (const table of ['prompts', 'answers']) {
    const names = (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name);
    assert.ok(names.includes('spoken_ms') && names.includes('spoken_chars'), table);
  }
  db.close();
});
