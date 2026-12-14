/**
 * V35 — the ambient sound is on by default. The only thing remembered is an explicit silence chosen with the
 * «Sonido» button, in its own key (not inside `GraphicsSettings`, whose shape the settings panel and its tests fix).
 */
export const SOUND_MUTED_KEY = 'carta.soundMuted';

type Lectura = Pick<Storage, 'getItem'>;
type Escritura = Pick<Storage, 'setItem' | 'removeItem'>;

/** `true` only when the visitor silenced the sound on purpose; missing, unreadable or unknown values mean «suena». */
export function loadSoundMuted(storage: Lectura | null | undefined): boolean {
  try { return storage?.getItem(SOUND_MUTED_KEY) === '1'; } catch { return false; }
}

/** Remembers an explicit silence; turning the sound back on forgets the key (the default is to sound). */
export function saveSoundMuted(storage: Escritura | null | undefined, muted: boolean): void {
  try {
    if (muted) storage?.setItem(SOUND_MUTED_KEY, '1');
    else storage?.removeItem(SOUND_MUTED_KEY);
  } catch { /* Private browsing: the choice lasts this visit. */ }
}

/** Events that count as a user activation for the browsers' autoplay policies (touchstart and a lone pointerdown
 * from touch do not in Chrome, hence pointerup/touchend/click as well). */
export const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

/**
 * Listens (capture, passive: it never blocks or alters the gesture) for the first real gestures on `target` and
 * calls `attempt` on each one until it returns `true` (audio running, or nothing left to unlock). Gestures for which
 * `skip` answers `true` are left alone (e.g. the sound button, whose own click decides). Returns the function that
 * stops listening; it is idempotent.
 */
export function armFirstGesture(
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>,
  attempt: (event: Event) => boolean,
  options: { skip?: (event: Event) => boolean } = {},
): () => void {
  let armed = true;
  const disarm = (): void => {
    if (!armed) return;
    armed = false;
    for (const type of UNLOCK_EVENTS) target.removeEventListener(type, onGesture, { capture: true });
  };
  function onGesture(event: Event): void {
    if (!armed) return;
    // Escape and lone modifiers do not activate the page: keep listening for a real key.
    if (event.type === 'keydown' && /^(Escape|Shift|Control|Alt|Meta|CapsLock|Tab)$/.test((event as KeyboardEvent).key ?? '')) return;
    try { if (options.skip?.(event)) return; } catch { /* a failing filter does not block the unlock */ }
    let done = false;
    try { done = attempt(event); } catch { done = false; }
    if (done) disarm();
  }
  for (const type of UNLOCK_EVENTS) target.addEventListener(type, onGesture, { capture: true, passive: true });
  return disarm;
}
