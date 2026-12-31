import { describe, expect, it } from 'vitest';
import { age, dayName, inches, isStale, localDate, modelsSentence, rangeText, signedInches } from '../../src/web/lib/format.ts';
import { rangeFrom } from '../../src/shared/snow-math.ts';
import { range } from './fixtures.ts';

const now = Date.parse('2026-12-30T05:30:00Z');

describe('snow amounts', () => {
  it('separates none, a trace and an inch', () => {
    expect([0, 0.04, 0.3, 0.99, 1, 9.6].map(inches)).toEqual(['0″', '0″', '<1″', '<1″', '1″', '10″']);
  });

  it('signs depth changes', () => {
    expect([7.2, -3, 0.2, -0.2].map(signedInches)).toEqual(['+7″', '−3″', 'No change', 'No change']);
  });
});

describe('rangeText', () => {
  it('shows the agreed amount with the spread', () => {
    expect(rangeText(range(10, 6, 14))).toEqual({
      amount: '10″',
      spread: '6–14″',
      spoken: '10″, forecasts range from 6″ to 14″',
    });
  });

  it('says so when the models agree', () => {
    expect(rangeText(range(0, 0, 0))).toMatchObject({ amount: '0″', spread: 'All agree' });
  });

  it('says when only two models are left', () => {
    expect(rangeText(range(61, 29, null))).toEqual({
      amount: '29″',
      spread: '2 sources: 29–61″',
      spoken: '29″, two sources range from 29″ to 61″',
    });
    expect(rangeText(range(8, 8.2, null))).toEqual({
      amount: '8″',
      spread: '2 sources agree',
      spoken: '8″, both available sources agree',
    });
  });

  it('never shows missing data as zero', () => {
    expect(rangeText(null)).toMatchObject({ amount: '–', spread: 'No data' });
    expect(rangeText(range(null, null, null))).toMatchObject({ amount: '–', spread: 'No data' });
  });

  it('has no headline amount with a single model', () => {
    expect(rangeText(range(null, 5, null))).toMatchObject({ amount: '–', spread: '1 source: 5″' });
  });
});

it('describes how many models back the range', () => {
  expect(modelsSentence(range(10, 6, 14))).toBe('All three forecasts fall between 6″ and 14″.');
  expect(modelsSentence(rangeFrom({ gfs: 10, ecmwf: 6, gem: 14, nws: 11 }))).toBe('All four forecasts fall between 6″ and 14″.');
  expect(modelsSentence(range(8, 8.2, null))).toBe('The two available forecasts agree.');
  expect(modelsSentence(range(8, null, null))).toMatch(/^Only one forecast/);
  expect(modelsSentence(range(null, null, null))).toMatch(/^No forecast/);
});

it('words ages', () => {
  const ago = (minutes: number) => age(new Date(now - minutes * 60_000).toISOString(), now);
  expect([0, 25, 100, 60 * 47, 60 * 72].map(ago)).toEqual(['just now', '25 min ago', '2 h ago', '47 h ago', '3 days ago']);
});

describe('isStale', () => {
  const forecast = (hoursOld: number) => new Date(now - hoursOld * 3_600_000).toISOString();

  it('trusts the server flag and a missing forecast', () => {
    expect(isStale({ stale: true, forecastAt: forecast(1) }, now)).toBe(true);
    expect(isStale({ stale: false, forecastAt: null }, now)).toBe(true);
    expect(isStale({ stale: false, forecastAt: forecast(11) }, now)).toBe(false);
  });

  it('catches an offline copy that was fresh when it was saved', () => {
    expect(isStale({ stale: false, forecastAt: forecast(13) }, now)).toBe(true);
  });
});

describe('dates', () => {
  it("uses the mountain's calendar day", () => {
    expect(localDate('America/Denver', now)).toBe('2026-12-29');
    expect(localDate('America/New_York', now)).toBe('2026-12-30');
  });

  it('names days without shifting them', () => {
    expect(dayName('2026-12-29', '2026-12-29')).toBe('Today');
    expect(dayName('2026-12-30', '2026-12-29')).toBe('Wed');
    expect(dayName('2026-12-29', '2026-12-29', 'dated')).toBe('Today');
    expect(dayName('2027-01-05', '2026-12-29', 'dated')).toBe('Tue 5');
    expect(dayName('2026-12-30', '2026-12-29', 'long')).toBe('Wednesday, Dec 30');
  });
});
