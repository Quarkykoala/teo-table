import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tableMeter, tableWords } from './tableMeter.ts';

test('tableMeter is null until both texts have at least 20 characters', () => {
  assert.equal(tableMeter('', 'a'.repeat(20)), null);
  assert.equal(tableMeter('a'.repeat(20), ''), null);
  assert.equal(tableMeter('a'.repeat(19), 'b'.repeat(20)), null);
  assert.equal(tableMeter('a'.repeat(20), 'b'.repeat(19)), null);
  assert.equal(tableMeter('   ', 'x'.repeat(50)), null);
  assert.equal(tableMeter('a'.repeat(20), 'a'.repeat(20)), 100);
});

test('word sets lowercase, drop stopwords and crudely stem', () => {
  assert.deepEqual([...tableWords('The cats are jumping')], ['cat', 'jump']);
  assert.deepEqual([...tableWords('running going things cared cares')], [
    'runn',
    'going',
    'thing',
    'car',
  ]);
  assert.deepEqual([...tableWords('ALPHA1, bravo! alpha1...')], ['alpha1', 'bravo']);
  assert.deepEqual([...tableWords('the and of to in is are')], []);
});

test('tableMeter rewards identical answers with 100 and disjoint equal text with 30', () => {
  const a = 'alpha bravo charlie delta echo';
  const b = 'alpha bravo charlie delta echo';
  assert.equal(tableMeter(a, b), 100);

  const disjoint = tableMeter('alpha alpha alpha alpha', 'omega omega omega omega');
  assert.equal(disjoint, 30);
});

test('tableMeter rounds to the nearest 10 using stemmed overlap and length similarity', () => {
  assert.equal(
    tableMeter('jumping jumping jumping jumping jumping', 'jump jump jump jump jump'),
    90,
  );
  assert.equal(tableMeter('alpha bravo alpha bravo', 'alpha delta alpha delta'), 70);
  assert.equal(tableMeter('alpha, bravo, charlie, delta', 'alpha bravo charlie delta'), 100);
});

test('tableMeter results are clamped to 0..100 in steps of 10', () => {
  const samples = [
    tableMeter('the quick brown fox jumps over the lazy dog', 'a completely different sentence with words'),
    tableMeter('I really enjoy cooking dinner at home with friends', 'I really love cooking dinner with close friends'),
    tableMeter('the the the the the the the', 'the the the the the the the'),
  ];
  for (const value of samples) {
    assert.notEqual(value, null);
    assert.ok(Number(value) >= 0 && Number(value) <= 100);
    assert.equal(Number(value) % 10, 0);
  }
  assert.equal(samples[2], 30);
});
