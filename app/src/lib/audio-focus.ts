/**
 * One thing plays (or records) at a time across the app (PLAN.md "Voice messages"): the podcast player, a voice
 * message, or a recording. Whatever starts claims the audio, and the one that had it is paused.
 */
type Owner = { id: string; pause: () => void };

let current: Owner | null = null;

/** Takes the audio for `id`, pausing whatever else had it. */
export function claimAudio(id: string, pause: () => void): void {
  const previous = current;
  current = { id, pause };
  if (previous && previous.id !== id) {
    try {
      previous.pause();
    } catch {
      // It's gone already.
    }
  }
}

/** Gives the audio back (finished, stopped), if `id` still has it. */
export function releaseAudio(id: string): void {
  if (current?.id === id) current = null;
}

/** Who has the audio now (tests). */
export function audioOwner(): string | null {
  return current?.id ?? null;
}
