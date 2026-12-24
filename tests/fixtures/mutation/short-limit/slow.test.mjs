import { test } from 'vitest';
test('is right, but slow', () => new Promise((resolve) => setTimeout(resolve, 200)));
