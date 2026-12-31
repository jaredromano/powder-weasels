import { expect, it } from 'vitest';
import { ALL_REGIONS, matches, regionOptions } from '../../src/web/lib/filters.ts';
import { mountain } from './fixtures.ts';

const vail = mountain('vail', 'Vail', 'Colorado', { epic: true });
const copper = mountain('copper', 'Copper', 'Colorado', { ikon: true });
const wolf = mountain('wolf', 'Wolf Creek', 'Colorado');
const heavenly = mountain('heavenly', 'Heavenly', 'California / Nevada', { epic: true });
const all = [vail, copper, wolf, heavenly];

it('combines the pass and the region', () => {
  const shown = (...by: ['any' | 'ikon' | 'epic', string]) => all.filter((m) => matches(m, ...by)).map((m) => m.id);
  expect(shown('any', ALL_REGIONS)).toHaveLength(4);
  expect(shown('ikon', 'Colorado')).toEqual(['copper']);
  expect(shown('any', 'Colorado')).toEqual(['vail', 'copper', 'wolf']);
  expect(shown('epic', 'Nevada')).toEqual(['heavenly']);
  expect(shown('ikon', 'Nevada')).toEqual([]);
});

it('lists the regions that have a mountain on the pass, and keeps the chosen one', () => {
  expect(regionOptions(all, 'any', ALL_REGIONS)).toEqual([
    { region: 'California', count: 1 },
    { region: 'Colorado', count: 3 },
    { region: 'Nevada', count: 1 },
  ]);
  expect(regionOptions(all, 'ikon', 'Nevada')).toEqual([
    { region: 'Colorado', count: 1 },
    { region: 'Nevada', count: 0 },
  ]);
});
