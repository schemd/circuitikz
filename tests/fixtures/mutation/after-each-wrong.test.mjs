import { afterEach, expect, test } from 'vitest';
afterEach(() => new Promise(() => {}), 30);
test('is wrong before its hook runs out of time', () => expect(1).toBe(2));
