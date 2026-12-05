import { SENT_MAX, sanitiseSent, type SaveData } from '../save';

/**
 * The player's own accepted ranking entries, kept in the save (`SaveData.sent`) to highlight them
 * on the ranking screen. `persist` is injected: the unit tests need no Phaser (the app's).
 */
export function makeSent(data: () => SaveData, persist: () => void) {
  return {
    markSent(level: string, at: number): void {
      const d = data();
      d.sent = sanitiseSent([...(d.sent ?? []), { level, at }]).slice(-SENT_MAX);
      persist();
    },
    sentByMe: (level: string, at: number): boolean =>
      (data().sent ?? []).some((e) => e.level === level && e.at === at),
  };
}

let bound: ReturnType<typeof makeSent> | null = null;
/** Called once by the app, with its save: until then, nothing is marked. */
export function bindSent(data: () => SaveData, persist: () => void): void {
  bound = makeSent(data, persist);
}
export const markSent = (level: string, at: number): void => bound?.markSent(level, at);
export const sentByMe = (level: string, at: number): boolean => bound?.sentByMe(level, at) ?? false;
