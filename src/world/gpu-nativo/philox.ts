/**
 * Philox4x32-10 (Random123). El producto alto se calcula con mitades u16,
 * de modo que cada suma cabe exactamente en la mantisa de Number.
 */
function alto(a: number, b: number): number {
  const a0 = a & 65535, a1 = a >>> 16, b0 = b & 65535, b1 = b >>> 16;
  return (a1 * b1 + Math.floor((a1 * b0 + a0 * b1 + ((a0 * b0) >>> 16)) / 65536)) >>> 0;
}

/** Cuatro palabras u32 del bloque Philox4x32-10 para semilla, tick, uid y bloque. */
export function philox4x32(semilla: number, tick: number, uid: number, bloque: number): readonly [number, number, number, number] {
  let a = uid >>> 0, b = Math.floor(uid / 2 ** 32), c = tick >>> 0, d = bloque >>> 0;
  let k0 = semilla >>> 0, k1 = Math.floor(tick / 2 ** 32);
  for (let i = 0; i < 10; i++) {
    const hiA = alto(a, 0xd2511f53), hiC = alto(c, 0xcd9e8d57);
    const loA = Math.imul(a, 0xd2511f53), loC = Math.imul(c, 0xcd9e8d57);
    a = hiC ^ b ^ k0; b = loC; c = hiA ^ d ^ k1; d = loA;
    k0 = (k0 + 0x9e3779b9) >>> 0; k1 = (k1 + 0xbb67ae85) >>> 0;
  }
  return [a >>> 0, b >>> 0, c >>> 0, d >>> 0];
}

/** Generador uniforme en [0, 1) sobre el flujo Philox de (semilla, tick, uid). */
export function azarPhilox(semilla: number, tick: number, uid: number): () => number {
  let flujo = 0, palabras = philox4x32(semilla, tick, uid, 0);
  return () => {
    if (flujo > 0 && (flujo & 3) === 0) palabras = philox4x32(semilla, tick, uid, flujo >>> 2);
    return palabras[flujo++ & 3]! / 2 ** 32;
  };
}
