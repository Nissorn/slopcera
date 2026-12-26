import { resolve } from 'node:path';

const port = Number(process.env.E2E_PORT ?? 4399);

/** Where the e2e run puts things. It reads `E2E_PORT` only; the rest is fixed so a failed run leaves evidence in a known place. */
export const E2E = {
  port,
  baseURL: `http://127.0.0.1:${port}`,
  workerLog: resolve(import.meta.dirname, '../../.generated/e2e/worker.log'),
  stateDir: resolve(import.meta.dirname, '../../.generated/e2e/state'),
  shotsDir: resolve(import.meta.dirname, '../../.generated/e2e-shots'),
} as const;
