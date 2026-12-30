import { expect, it } from 'vitest';
import { alertOutlook, parseThreshold, stepThreshold } from '../../src/web/lib/follow.ts';
import { range } from './fixtures.ts';

it.each([
  ['1', 1],
  [' 48 ', 48],
  ['0', null],
  ['49', null],
  ['6.5', null],
  ['-6', null],
  ['', null],
  ['six', null],
])('reads a threshold of "%s" as %s', (text, expected) => expect(parseThreshold(text)).toBe(expected));

it.each([
  ['12', -1, 11],
  ['48', 1, 48],
  ['60', -1, 48],
  ['60', 1, 48],
  ['0', 1, 1],
  ['', 1, 7],
  ['six', -1, 5],
])('steps "%s" by %s to %s', (text, by, expected) => expect(stepThreshold(text, by, 6)).toBe(expected));

it('compares the amount two models reach, not the highest', () => {
  expect(alertOutlook(range(12, 8, 5), 8)).toContain('8″, enough');
  expect(alertOutlook(range(12, 8, 5), 9)).toContain('8″, not enough');
});

it("doesn't promise an alert for an amount that only rounds up to the threshold", () => {
  expect(alertOutlook(range(7, 5.8, 5), 6)).toContain('just under 6″');
});

it('says nothing without two models', () => {
  expect(alertOutlook(range(9, null, null), 6)).toBe('');
  expect(alertOutlook(undefined, 6)).toBe('');
});
