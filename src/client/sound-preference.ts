/**
 * El sonido ambiente está encendido por defecto. Solo se recuerda un silencio explícito del botón «Sonido»,
 * en su propia clave (no dentro de `GraphicsSettings`, cuya forma fijan el panel de ajustes y sus pruebas).
 */
export const SOUND_MUTED_KEY = 'carta.soundMuted';

type Lectura = Pick<Storage, 'getItem'>;
type Escritura = Pick<Storage, 'setItem' | 'removeItem'>;

/** `true` solo si el visitante silenció el sonido a propósito; un valor ausente, ilegible o desconocido significa «suena». */
export function loadSoundMuted(storage: Lectura | null | undefined): boolean {
  try { return storage?.getItem(SOUND_MUTED_KEY) === '1'; } catch { return false; }
}

/** Recuerda un silencio explícito; volver a encender olvida la clave (el defecto es que suene). */
export function saveSoundMuted(storage: Escritura | null | undefined, muted: boolean): void {
  try {
    if (muted) storage?.setItem(SOUND_MUTED_KEY, '1');
    else storage?.removeItem(SOUND_MUTED_KEY);
  } catch { /* Navegación privada: la elección dura solo esta visita. */ }
}

/** Eventos que cuentan como activación del usuario para la política de autoplay (en Chrome, touchstart y un
 * pointerdown suelto de un toque no bastan; por eso también pointerup, touchend y click). */
export const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

/**
 * Escucha en captura y pasivo (no bloquea ni altera el gesto) los primeros gestos reales en `target` y llama a
 * `attempt` en cada uno hasta que devuelve `true` (audio en marcha, o ya no queda nada que desbloquear). Los gestos
 * en los que `skip` responde `true` se dejan pasar (p. ej. el botón de sonido, cuyo clic decide solo). Devuelve la
 * función que deja de escuchar; es idempotente.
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
    // Escape y los modificadores sueltos no activan la página: se sigue escuchando una tecla real.
    if (event.type === 'keydown' && /^(Escape|Shift|Control|Alt|Meta|CapsLock|Tab)$/.test((event as KeyboardEvent).key ?? '')) return;
    try { if (options.skip?.(event)) return; } catch { /* un filtro que falla no bloquea el desbloqueo */ }
    let done = false;
    try { done = attempt(event); } catch { done = false; }
    if (done) disarm();
  }
  for (const type of UNLOCK_EVENTS) target.addEventListener(type, onGesture, { capture: true, passive: true });
  return disarm;
}
