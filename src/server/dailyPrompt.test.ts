import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDatabase, seedIfEmpty } from './db.ts';
import { getDailyPrompt, publishDailyPrompt, startDailyPrompts } from './dailyPrompt.ts';
import { SEED_AUTHOR_NAME, SEED_PROMPTS } from './seed.ts';
import { createAnswer, getPromptById, listWall } from './wall.ts';

const zone = 'America/New_York';
const midnight = Date.parse('2027-03-14T05:00:00Z');
const hour = 3_600_000;

test('the daily Wall thread rolls at local midnight, survives restarts and keeps yesterday’s replies', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: midnight - 1 });
  const db = createDatabase(':memory:');
  seedIfEmpty(db);
  const today = () => getDailyPrompt(db, Date.now(), zone);
  const schedule = startDailyPrompts(db, zone);
  try {
    const first = today();
    assert.equal(first.refreshAt, midnight);
    assert.ok(first.promptId);
    const original = getPromptById(db, first.promptId)!;
    assert.equal(original.author, SEED_AUTHOR_NAME);
    assert.equal(original.scheduled, true);
    assert.equal(SEED_PROMPTS.includes(original.text), false);
    db.prepare("INSERT INTO users (id, created_at) VALUES ('a', 1)").run();
    createAnswer(db, { userId: 'a', anonymous: false, promptId: original.id, text: 'A long walk', composeMs: 1000, keystrokes: 11 }, Date.now());
    publishDailyPrompt(db, Date.now(), zone);
    assert.deepEqual(today(), first);
    assert.equal(listWall(db, { limit: 50 }).prompts.length, SEED_PROMPTS.length + 1);
    t.mock.timers.tick(1);
    const second = today();
    assert.ok(second.promptId);
    assert.notEqual(second.promptId, first.promptId);
    assert.notEqual(getPromptById(db, second.promptId)?.text, original.text);
    assert.equal(getPromptById(db, original.id)?.answers[0].text, 'A long walk');
    assert.equal(getPromptById(db, original.id)?.scheduled, true);
    assert.equal(second.refreshAt, midnight + 23 * hour);
    t.mock.timers.tick(23 * hour);
    assert.notEqual(today().promptId, second.promptId);
    assert.equal(listWall(db, { limit: 50 }).prompts.length, SEED_PROMPTS.length + 3);
  } finally {
    schedule.stop();
    db.close();
  }
});

test('a month of distinct Wall prompts, with no backfill, duplicates or re-posting after moderation', () => {
  const db = createDatabase(':memory:');
  try {
    const now = Date.parse('2027-11-07T04:00:00Z');
    for (let i = 0; i < 30; i++) {
      publishDailyPrompt(db, now - i * 24 * hour, zone);
    }
    const wall = () => listWall(db, { limit: 50 }).prompts;
    assert.equal(new Set(wall().map((p) => p.text)).size, 30);
    const { promptId, refreshAt } = getDailyPrompt(db, now, zone);
    assert.equal(refreshAt, now + 25 * hour);
    assert.ok(promptId);
    for (const user of ['a', 'b', 'c']) {
      db.prepare('INSERT INTO users (id, created_at) VALUES (?, 1)').run(user);
      db.prepare("INSERT INTO reports (item_type, item_id, user_id, created_at) VALUES ('prompt', ?, ?, ?)").run(promptId, user, now);
    }
    assert.equal(getDailyPrompt(db, now, zone).promptId, null);
    db.prepare('DELETE FROM prompts WHERE id = ?').run(promptId);
    publishDailyPrompt(db, now, zone);
    assert.equal(getDailyPrompt(db, now, zone).promptId, null);
    publishDailyPrompt(db, now + 10 * 24 * hour, zone);
    assert.equal(wall().length, 30);
  } finally {
    db.close();
  }
});
