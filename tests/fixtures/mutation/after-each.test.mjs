import { afterEach, test } from 'vitest';
afterEach(() => new Promise(() => {}), 30);
test('passes before it is cleaned up', () => {});
