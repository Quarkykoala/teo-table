import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LoveNodeView } from '../types.ts';
import { MapRarity } from './MapRarity.tsx';

const detail = (id: number, quote: string, others: number, rarity = 1): LoveNodeView => ({
  id, quote, others, rarity, mentions: 1, category: 'Rituals', said: null, fromWall: null, addedAt: null,
});
const render = (mapCount: number, nodes: LoveNodeView[]) =>
  renderToStaticMarkup(createElement(MapRarity, { nodes, mapCount })).replace(/<[^>]*>/g, '');

test('the first map gets a quote without claiming rarity, even when all its counts are zero', () => {
  const result = render(1, [detail(1, 'collecting seashells', 0)]);
  assert.match(result, /“collecting seashells”/);
  assert.match(result, /first map/);
  assert.doesNotMatch(result, /rare|only yours|1 of 1/);
});

test('a real count wins over a larger matching weight and includes the owner exactly once', () => {
  const nodes = [detail(1, 'film cameras', 3), detail(2, 'long walks', 1, 0.26)];
  const result = render(17, nodes);
  assert.match(result, /Your rarest detail/);
  assert.match(result, /“long walks”/);
  assert.match(result, /2 of 17 maps/);
  assert.equal(nodes[0].id, 1, 'the map layout keeps its original order');
});

test('ties prefer specific details and universal interests are not called rare', () => {
  const result = render(12, [detail(1, 'coffee', 0, 0.27), detail(2, 'collecting vintage cameras', 0)]);
  assert.match(result, /One of your rarest details/);
  assert.match(result, /“collecting vintage cameras”/);
  assert.match(result, /Of 12 maps on TwoTable, only yours/);
  const both = render(2, [detail(1, 'film cameras', 1)]);
  assert.match(both, /Both maps/);
  assert.doesNotMatch(both, /rare/);
  assert.match(render(7, [detail(1, 'film cameras', 6)]), /All 7 maps/);
});
