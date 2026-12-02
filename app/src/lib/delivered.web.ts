import type { CaughtUp } from './push-route';

/** Browsers show no Circlo notifications to take away (see delivered.ts). */
export async function clearDelivered(_view: CaughtUp): Promise<void> {}
