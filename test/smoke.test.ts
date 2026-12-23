import { expect, it } from 'vitest';
import { app } from './support';

it('serves the home page', async () => {
  const res = await app('/');
  expect(res.status, 'GET / status').toBe(200);
  expect(await res.text()).toContain('Slopsera');
});
