// PRNG Philox 4x32 de 10 rondas en dispositivo. siguiente() entrega
// uniformes en [0, 1). azar_actor parte tick y uid en mitades de 32 bits.
#pragma once
#include <stdint.h>

struct Philox {
  uint32_t semilla, tick, tickAlto, uid, uidAlto, flujo = 0;
  uint4 bloque;
  __device__ double siguiente() {
    if ((flujo & 3u) == 0) {
      uint32_t k0 = semilla, k1 = tickAlto;
      uint32_t a = uid, b = uidAlto, c = tick, d = flujo >> 2;
      for (int i = 0; i < 10; ++i) {
        uint32_t hiA = __umulhi(a, 0xd2511f53u), hiC = __umulhi(c, 0xcd9e8d57u);
        uint32_t loA = a * 0xd2511f53u, loC = c * 0xcd9e8d57u;
        a = hiC ^ b ^ k0; b = loC; c = hiA ^ d ^ k1; d = loA;
        k0 += 0x9e3779b9u; k1 += 0xbb67ae85u;
      }
      bloque = make_uint4(a, b, c, d);
    }
    uint32_t k = flujo++ & 3u;
    return (k == 0 ? bloque.x : k == 1 ? bloque.y : k == 2 ? bloque.z : bloque.w) * 0x1p-32;
  }
};

__device__ inline Philox azar_actor(unsigned semilla, double tick, double uid) {
  auto t = static_cast<uint64_t>(tick), u = static_cast<uint64_t>(uid);
  return {semilla, uint32_t(t), uint32_t(t >> 32), uint32_t(u), uint32_t(u >> 32)};
}
