import { expect, it } from 'vitest';
import { MOUNTAINS, MOUNTAINS_BY_ID } from '../../src/shared/mountains.ts';

it('has unique mountain ids', () => expect(MOUNTAINS_BY_ID.size).toBe(MOUNTAINS.length));
