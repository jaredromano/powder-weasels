import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchConditions } from '../../src/worker/lib/snotel.ts';
import fixture from './fixtures/snotel.json';
import { mountain, utc } from './forecast-helpers.ts';

const NOW = utc('2026-12-29T22:40:00Z'); // 14:40 station time
const alta = mountain('a');
const station = alta.snotel!;
const upstream = vi.fn<typeof fetch>();

beforeEach(() => void vi.stubGlobal('fetch', upstream));
afterEach(() => {
  vi.unstubAllGlobals();
  upstream.mockReset();
});

type Values = [date: string, value: number | null | undefined][];

async function conditions(elements: Record<string, Values>, now = NOW) {
  upstream.mockImplementation(async () =>
    Response.json([
      {
        stationTriplet: station.triplet,
        data: Object.entries(elements).map(([elementCode, values]) => ({
          stationElement: { elementCode },
          values: values.map(([date, value]) => ({ date, value })),
        })),
      },
    ]),
  );
  return (await fetchConditions([alta], now)).get('a');
}

it('reads a recorded response', async () => {
  upstream.mockImplementation(async () => Response.json(fixture));
  expect((await fetchConditions([alta], NOW)).get('a')).toEqual({
    stationName: 'Snowbird',
    stationElevationFt: 9177,
    distanceMi: 1.6,
    observedAt: '2026-12-29T22:00:00.000Z',
    depthIn: 30,
    depthChange24hIn: null,
    depthChange7dIn: null,
    sweIn: 10.3,
    tempF: 30.9,
    gainsIn: {},
    gainToday: null,
  });
});

it('reads station time as a fixed offset, also in summer and in Alaska', async () => {
  const summer = await conditions({ TOBS: [['2027-07-01 00:00', 60]] }, utc('2027-07-01T08:30:00Z'));
  expect(summer!.observedAt).toBe('2027-07-01T08:00:00.000Z');

  const alaska = mountain('ak', { snotel: { ...station, triplet: '1001:AK:SNTL' } });
  upstream.mockImplementation(async () => Response.json([{ ...fixture[0], stationTriplet: alaska.snotel!.triplet }]));
  const result = await fetchConditions([alaska], NOW + 3600);
  expect(result.get('ak')!.observedAt).toBe('2026-12-29T23:00:00.000Z');
});

it('compares depth to the nearest reading within three hours', async () => {
  const result = await conditions({
    SNWD: [
      ['2026-12-22 11:00', 20],
      ['2026-12-28 12:00', 24],
      ['2026-12-28 15:00', 26],
      ['2026-12-29 14:00', 30],
    ],
  });
  expect(result).toMatchObject({ depthIn: 30, depthChange24hIn: 4, depthChange7dIn: 10 });
});

it('has no change when the nearest reading is more than three hours off or null', async () => {
  const result = await conditions({
    SNWD: [
      ['2026-12-22 10:00', 20],
      ['2026-12-28 10:00', 24],
      ['2026-12-28 14:00', null],
      ['2026-12-29 14:00', 30],
    ],
  });
  expect(result).toMatchObject({ depthIn: 30, depthChange24hIn: null, depthChange7dIn: null });
});

it('falls back past gaps to the latest real reading and dates it by the depth', async () => {
  const result = await conditions({
    SNWD: [['2026-12-29 09:00', 0], ['2026-12-29 13:00', null], ['2026-12-29 14:00', undefined]],
    TOBS: [['2026-12-29 14:00', -2.5]],
  });
  expect(result).toMatchObject({ depthIn: 0, tempF: -2.5, sweIn: null, observedAt: '2026-12-29T17:00:00.000Z' });
});

it('measures each past day from midnight to midnight in the mountain timezone, never below zero', async () => {
  const result = await conditions({
    SNWD: [
      // Station time is an hour behind Denver, so local midnight is 23:00.
      ['2026-12-25 23:00', 20],
      ['2026-12-26 12:00', 40],
      ['2026-12-26 23:00', 29],
      ['2026-12-27 23:00', 26],
      ['2026-12-28 23:00', null],
      ['2026-12-29 01:00', 31],
      ['2026-12-29 14:00', 50],
    ],
  });
  expect(result!.gainsIn).toEqual({ '2026-12-26': 9, '2026-12-27': 0, '2026-12-28': 5 });
});

it('measures today from midnight to the latest reading, apart from the whole days', async () => {
  const SNWD: Values = [
    ['2026-12-27 23:00', 20],
    ['2026-12-28 23:00', 22],
    ['2026-12-29 09:00', 25],
    ['2026-12-29 13:00', 27],
    ['2026-12-29 14:00', null],
  ];
  const result = await conditions({ SNWD });
  expect(result!.gainToday).toEqual({ date: '2026-12-29', gainIn: 5 });
  expect(result!.gainsIn).toEqual({ '2026-12-28': 2 });

  SNWD.push(['2026-12-29 14:00', 21]);
  expect((await conditions({ SNWD }))!.gainToday).toEqual({ date: '2026-12-29', gainIn: 0 });
});

it('has no gain for today without a reading near midnight and a later one', async () => {
  expect((await conditions({ SNWD: [['2026-12-29 03:00', 20], ['2026-12-29 14:00', 25]] }))!.gainToday).toBeNull();
  // 00:30 in Denver. The latest reading is from before midnight.
  const night = utc('2026-12-30T07:30:00Z');
  expect((await conditions({ SNWD: [['2026-12-29 14:00', 20], ['2026-12-29 22:00', 25]] }, night))!.gainToday).toBeNull();
});

it('skips a false depth spike, now and in later comparisons', async () => {
  // Brighton's readings on 2026-12-29.
  const SNWD: Values = [
    ['2026-12-29 05:00', 23],
    ['2026-12-29 06:00', 23],
    ['2026-12-29 07:00', 23],
    ['2026-12-29 08:00', 23],
    ['2026-12-29 09:00', 88],
    ['2026-12-29 10:00', null],
    ['2026-12-29 11:00', 23],
  ];
  expect(await conditions({ SNWD }, utc('2026-12-29T17:10:00Z'))).toMatchObject({
    depthIn: 23,
    observedAt: '2026-12-29T16:00:00.000Z',
  });
  SNWD.push(['2026-12-30 09:00', 25]);
  expect(await conditions({ SNWD }, utc('2026-12-30T17:10:00Z'))).toMatchObject({ depthIn: 25, depthChange24hIn: 2 });
});

it('accepts a real jump in depth after three readings', async () => {
  const SNWD: Values = [10, 10, 10, 10, 10, 24, 24, 24].map((v, i) => [`2026-12-29 0${i}:00`, v]);
  expect(await conditions({ SNWD }, utc('2026-12-29T15:10:00Z'))).toMatchObject({ depthIn: 10 });
  SNWD.push(['2026-12-29 08:00', 24]);
  expect(await conditions({ SNWD }, utc('2026-12-29T16:10:00Z'))).toMatchObject({ depthIn: 24 });
});

it('ignores readings older than 24 hours or in the future', async () => {
  expect(await conditions({ SNWD: [['2026-12-28 14:00', 30], ['2026-12-29 15:00', 99]] })).toBeNull();
  expect(await conditions({ SNWD: [['2026-12-28 14:00', 30]], WTEQ: [['2026-12-29 14:00', 5]] })).toMatchObject({
    depthIn: null,
    sweIn: 5,
  });
});

it('reports a station missing from the response as null', async () => {
  upstream.mockImplementation(async () => Response.json(fixture));
  const other = mountain('b', { snotel: { ...station, triplet: '1:CO:SNTL' } });
  const neighbor = mountain('c');
  const result = await fetchConditions([alta, other, neighbor], NOW);
  expect(result.get('b')).toBeNull();
  expect(result.get('c')).toEqual(result.get('a'));
  expect(new URL(String(upstream.mock.calls[0]![0])).searchParams.get('stationTriplets')).toBe('766:UT:SNTL,1:CO:SNTL');
});

it.each([
  ['an empty list', () => Response.json([])],
  ['malformed JSON', () => new Response('[{')],
  ['a server error', () => new Response('down', { status: 503 })],
])('rejects %s', async (_, response) => {
  upstream.mockImplementation(async () => response());
  await expect(fetchConditions([alta], NOW)).rejects.toThrow();
});

it('asks for twelve days of depth but only two of the rest', async () => {
  upstream.mockImplementation(async () => Response.json(fixture));
  await fetchConditions([alta], NOW);
  const asked = upstream.mock.calls.map(([url]) => new URL(String(url)).searchParams);
  expect(asked.map((p) => [p.get('elements'), p.get('beginDate')])).toEqual([
    ['SNWD', '2026-12-17 22:40'],
    ['WTEQ,TOBS', '2026-12-27 22:40'],
  ]);
});

it('measures ten whole days', async () => {
  const SNWD: Values = Array.from({ length: 12 }, (_, i) => [`2026-12-${17 + i} 23:00`, 20 + i]);
  const { gainsIn } = (await conditions({ SNWD: [...SNWD, ['2026-12-29 14:00', 31]] }))!;
  expect(Object.keys(gainsIn)).toHaveLength(10);
  expect(gainsIn).toMatchObject({ '2026-12-19': 1, '2026-12-28': 1 });
});
