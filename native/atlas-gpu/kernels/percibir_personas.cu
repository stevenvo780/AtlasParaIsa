// Un hilo por persona. En un disco de radio 7 marca hasta siete celdas
// candidatas y, si hay slot de cerebro, evalua una red 12-8-12 con
// softsign sobre la politica residente.
#include "percepcion_abi.cuh"

struct EntradaPersona {
  double x, y, slotCerebro, paginas[4], observacion[12], sesgo[12];
};
struct Persona {
  uint16_t candidatas[7], reservado;
  float utilidad[12];
};
static_assert(sizeof(EntradaPersona) == 31 * 8 && sizeof(Persona) == 64);

__device__ inline double softsign(double x) { return x / (1 + fabs(x)); }

extern "C" __global__ void percibir_personas(
    const double* paquete, const double* terreno, const double* politica,
    unsigned inicio, unsigned n, unsigned salida, unsigned paso,
    Cabecera* cabecera, const double* configuracion) {
  unsigned i = fila_cuda();
  if (i >= n) return;
  const auto* fuente = reinterpret_cast<const Cabecera*>(paquete);
  if (i == 0) *cabecera = *fuente;
  auto& out = reinterpret_cast<Persona*>(reinterpret_cast<char*>(cabecera) + salida)[i];
  const auto& actor = reinterpret_cast<const EntradaPersona*>(paquete + inicio)[i];
  constexpr int L = 15, C = L * L, CENTRO = C / 2, RADIO = 7;
  const double* umbral = configuracion;
  const double* distancias = configuracion + 7;
  int x = int(actor.x), y = int(actor.y), px = (x - RADIO) >> 4, py = (y - RADIO) >> 4;
  int celdas[C];
  int8_t pasos[C];
  uint8_t cola[C];
  for (int k = 0; k < C; ++k) {
    int dx = k % L - RADIO, dy = k / L - RADIO;
    int c = dx * dx + dy * dy <= RADIO * RADIO ? celda_de(x + dx, y + dy, px, py, actor.paginas) : -1;
    double t = c < 0 ? 0 : campo(terreno, 7, 0, c);
    celdas[k] = t >= 2 && t <= 4 ? c : -1;
    pasos[k] = celdas[k] >= 0 ? -1 : -2;
  }
  cola[0] = CENTRO; pasos[CENTRO] = 0;
  for (unsigned p = 0, fin = 1; p < fin; ++p) {
    int k = cola[p], lx = k % L, ly = k / L;
    int vecinas[] = {lx < L - 1 ? k + 1 : -1, ly < L - 1 ? k + L : -1,
                     lx > 0 ? k - 1 : -1, ly > 0 ? k - L : -1};
    for (int v : vecinas) {
      if (v < 0 || pasos[v] != -1) continue;
      pasos[v] = pasos[k] + 1;
      cola[fin++] = v;
    }
  }
  double mejor[7];
  for (int q = 0; q < 7; ++q) { mejor[q] = INFINITY; out.candidatas[q] = UINT16_MAX; }
  out.reservado = 0;
  for (int k = 0; k < C; ++k) {
    int c = celdas[k];
    if (c < 0) continue;
    double t = campo(terreno, 7, 0, c), comida = campo(terreno, 7, 1, c), agua = campo(terreno, 7, 2, c);
    double madera = campo(terreno, 7, 3, c), piedra = campo(terreno, 7, 4, c);
    double humedad = campo(terreno, 7, 5, c), vegetacion = campo(terreno, 7, 6, c);
    double d = distancias[k];
    bool descubierto = t >= 2 && t <= 3;
    bool m = madera >= umbral[2], p = piedra >= umbral[2];
    bool filtra[] = {pasos[k] >= 0 && comida >= umbral[0], pasos[k] >= 0 && agua >= umbral[1], m, p, m && p,
      descubierto && humedad >= umbral[3] && vegetacion <= umbral[4],
      descubierto && humedad >= umbral[5] && vegetacion >= umbral[6]};
    for (int q = 0; q < 7; ++q) {
      if (!filtra[q]) continue;
      double clave = q == 0 ? d + -2 * comida : d;
      if (clave < mejor[q]) { mejor[q] = clave; out.candidatas[q] = k; }
    }
  }
  if (actor.slotCerebro < 0) {
    for (auto& u : out.utilidad) u = 0;
    return;
  }
  const double* w = politica + unsigned(actor.slotCerebro) * paso;
  double ocultas[8];
  for (int h = 0; h < 8; ++h) {
    double z = w[96 + h];
    for (int j = 0; j < 12; ++j) z = z + actor.observacion[j] * w[h * 12 + j];
    ocultas[h] = softsign(z);
  }
  for (int k = 0; k < 12; ++k) {
    double z = w[200 + k];
    for (int h = 0; h < 8; ++h) z = z + ocultas[h] * w[104 + k * 8 + h];
    out.utilidad[k] = float(softsign(z + actor.sesgo[k]));
  }
}
