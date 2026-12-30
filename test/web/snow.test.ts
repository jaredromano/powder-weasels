import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { DayColumn, GroupTotal } from '../../src/web/components/snow.tsx';
import { linearHeight, squareRootHeight } from '../../src/web/lib/scale.ts';
import { range } from './fixtures.ts';

const day = (r: ReturnType<typeof range>) =>
  renderToStaticMarkup(createElement(DayColumn, { range: r, height: linearHeight(10), name: 'Wed' }));
const total = (r: ReturnType<typeof range>) => renderToStaticMarkup(createElement(GroupTotal, { range: r }));

it('draws the "all" layer only when every model has data', () => {
  expect(day(range(2, 4, 6))).toContain('pile-all');
  expect(day(range(2, 4, null))).not.toContain('pile-all');
  expect(day(range(2, 4, null))).toContain('pile-two');
});

it("hides a day's short text from screen readers, which get the full sentence", () => {
  for (const html of [day(range(2, 4, 6)), day(range(null, null, null))]) {
    expect(html.replace(/<(span|div) [^>]*aria-hidden="true".*?<\/\1>/g, '')).not.toMatch(/Wed|″|–|No data/);
  }
});

it('says a group has no total instead of no data', () => {
  expect(total(range(null, null, null))).toMatch(/no total, some days are missing.*No total/);
  expect(total(range(2, 4, 6))).toContain('2–6″');
});

it('keeps small amounts visible in the list next to a big storm', () => {
  const height = squareRootHeight(36);
  expect([0, 1, 9, 36].map((v) => Math.round(height(v)))).toEqual([0, 17, 50, 100]);
});
