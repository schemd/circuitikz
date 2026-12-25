import { afterEach, test } from 'vitest';
afterEach(() => new Promise(() => {}), 30);
test('never settles, nor does its hook', () => new Promise(() => {}), 30);
