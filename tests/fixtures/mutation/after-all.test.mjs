import { afterAll, test } from 'vitest';
afterAll(() => new Promise(() => {}), 30);
test('passes before the file is cleaned up', () => {});
