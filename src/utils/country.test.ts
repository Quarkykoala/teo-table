import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { countryLabel, countryName, countryOptions, flagEmoji, isCountryCode } from './country.ts';

describe('country helpers', () => {
  test('turns ISO codes into regional-indicator flag emoji', () => {
    assert.equal(flagEmoji('JP'), '🇯🇵');
    assert.equal(flagEmoji('fr'), '🇫🇷');
    assert.equal(flagEmoji('US'), '🇺🇸');
    assert.equal(flagEmoji('J'), '');
    assert.equal(flagEmoji('not-a-code'), '');
  });

  test('names countries and falls back to the code for malformed input', () => {
    assert.equal(countryName('JP'), 'Japan');
    assert.equal(countryLabel('JP'), '🇯🇵 Japan');
    assert.equal(countryName('not-a-code'), 'NOT-A-CODE');
  });

  test('builds a sorted list of selectable countries', () => {
    const options = countryOptions();
    assert.ok(options.length > 200);
    const japan = options.find((option) => option.code === 'JP');
    assert.deepEqual(japan, { code: 'JP', name: 'Japan', flag: '🇯🇵' });
    const names = options.map((option) => option.name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
  });

  test('validates ISO alpha-2 codes', () => {
    assert.equal(isCountryCode('jp'), true);
    assert.equal(isCountryCode('JPN'), false);
    assert.equal(isCountryCode(''), false);
    assert.equal(isCountryCode(null), false);
  });
});
