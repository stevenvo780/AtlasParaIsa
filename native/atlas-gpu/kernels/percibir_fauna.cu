// Un hilo por animal. Con el paquete, el derivado del terreno y el frente
// de vecinos elige reposo, huida, beber, pastar, cazar o explorar.
// Los empates salen de philox.cuh, con semilla, tick y uid del actor.
#include <initializer_list>
#include "percepcion_abi.cuh"
#include "philox.cuh"

enum Accion { Reposo, Huida, Beber, Pastar, Cazar, Explorar };
enum Razon { Saciado, Amenaza, Agua, CarronaCerca, CarronaAqui, Presa, Pasto, Pareja, Sed, Explora };
struct EntradaFauna {
  double x, y, uid, slot, radio, acuatico, masa, huella, velocidad, cautela, carn, fertil;
  double hambre, hambreVital, sed, reservaRel, reservaJ, habituacion, sobresalto, jCarne;
  double hueco, saciedad, jComida, jPasto, racionPasto, racionCarne, alarma;
  double recuerda, aguaX, aguaY, rumbo, rumboX, rumboY;
  double paginas[4], inicioIndice, finIndice, genes[11], dueno;
};
struct Vecino {
  double x, y, uid, ref, persona, masa, carn, velocidad, defensa, pareja, genes[11];
};
struct Decision {
  double presa;
  int32_t x, y;
  uint32_t accion, razon;
  double pareja, huyeDe, miedo, habituacion;
};
static_assert(sizeof(EntradaFauna) == 51 * 8 && sizeof(Vecino) == 21 * 8 && sizeof(Decision) == 56);

constexpr int RADIO = 6, L = 13, C = L * L, CENTRO = C / 2;
struct Celda { double d, agua, libre, pasto, carrona, humedad; bool habitable; };
__device__ inline double sat(double x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
__device__ inline int dx(int k) { return k % L - RADIO; }
__device__ inline int dy(int k) { return k / L - RADIO; }
__device__ inline void mover(Decision& out, const EntradaFauna& a, int k) {
  out.x = int(a.x) + dx(k); out.y = int(a.y) + dy(k);
}
__device__ inline int agua_accesible(const Celda* celdas, double huella) {
  if (celdas[CENTRO].agua > 0) return CENTRO;
  uint8_t cola[C], primero[C], visitado[C] = {};
  cola[0] = CENTRO; visitado[CENTRO] = 1;
  for (int i = 0, fin = 1; i < fin; ++i) {
    int k = cola[i], lx = k % L, ly = k / L;
    if (k != CENTRO && celdas[k].agua > 0) return primero[k];
    int vecinas[] = {lx < L - 1 ? k + 1 : -1, lx > 0 ? k - 1 : -1,
                     ly < L - 1 ? k + L : -1, ly > 0 ? k - L : -1};
    for (int v : vecinas) {
      if (v < 0 || visitado[v] || !celdas[v].habitable || celdas[v].libre < huella) continue;
      visitado[v] = 1; primero[v] = k == CENTRO ? v : primero[k];
      cola[fin++] = v;
    }
  }
  return -1;
}
__device__ inline void explorar(Decision& out, const EntradaFauna& a, const Celda* celdas, Philox& azar, bool busca) {
  double mejor = -INFINITY, n = 0;
  bool recuerda = busca && a.recuerda;
  double distancia = recuerda ? fabs(a.x - a.aguaX) + fabs(a.y - a.aguaY) : 0;
  for (int k : {CENTRO - L, CENTRO - 1, CENTRO + 1, CENTRO + L}) {
    const Celda& c = celdas[k];
    if (!c.habitable || c.libre < a.huella) continue;
    double x = a.x + dx(k), y = a.y + dy(k);
    double avance = recuerda ? fmax(0.0, distancia - (fabs(x - a.aguaX) + fabs(y - a.aguaY))) : 0;
    double rumbo = a.rumbo && x == a.rumboX && y == a.rumboY ? 0.25 : 0;
    double valor = busca ? avance + c.humedad + rumbo : rumbo;
    if (valor > mejor) { mejor = valor; n = 0; }
    if (valor == mejor && azar.siguiente() * ++n < 1) mover(out, a, k);
  }
  out.accion = Explorar; out.razon = busca ? Sed : Explora;
}

extern "C" __global__ void percibir_fauna(
    const double* paquete, const double* derivado, const Vecino* frente,
    unsigned inicio, unsigned indice, unsigned n, unsigned salida, unsigned semilla, Cabecera* cabecera) {
  unsigned i = fila_cuda();
  if (i >= n) return;
  const auto* meta = reinterpret_cast<const Cabecera*>(paquete);
  if (i == 0) *cabecera = *meta;
  auto& out = reinterpret_cast<Decision*>(reinterpret_cast<char*>(cabecera) + salida)[i];
  const auto& a = reinterpret_cast<const EntradaFauna*>(paquete + inicio)[i];
  auto azar = azar_actor(semilla, meta->tick, a.uid);
  out = {-1, int(a.x), int(a.y), Reposo, Saciado, 0, 0, 0, 0};
  bool carnivoro = a.carn * a.jCarne > (1 - a.carn) * a.jPasto;
  int px = (int(a.x) - RADIO - 1) >> 4, py = (int(a.y) - RADIO - 1) >> 4;
  double radio2 = a.radio * a.radio;
  Celda celdas[C];
  double carronaAqui = 0;
  for (int k = 0; k < C; ++k) {
    auto& c = celdas[k];
    c.habitable = false; c.agua = 0;
    int dist2 = dx(k) * dx(k) + dy(k) * dy(k);
    if (dist2 > int(radio2)) continue;
    int id = celda_de(out.x + dx(k), out.y + dy(k), px, py, a.paginas);
    if (id < 0) continue;
    double t = campo(derivado, 8, 0, id);
    if (k == CENTRO) carronaAqui = campo(derivado, 8, 5, id);
    c.habitable = a.acuatico ? t == 1 : t == 2 || t == 3;
    if (!c.habitable) continue;
    c.d = sqrt(double(dist2));
    c.humedad = sat(campo(derivado, 8, 1, id));
    c.agua = campo(derivado, 8, 2, id);
    double dueno = campo(derivado, 8, 3, id);
    const int xs[] = {1, -1, 0, 0}, ys[] = {0, 0, 1, -1};
    for (int v = 0; v < 4; ++v) {
      int vecino = celda_de(out.x + dx(k) + xs[v], out.y + dy(k) + ys[v], px, py, a.paginas);
      if (vecino < 0 || campo(derivado, 8, 0, vecino) <= 0 || campo(derivado, 8, 3, vecino) != dueno) continue;
      c.agua = fmax(c.agua, campo(derivado, 8, 2, vecino));
      if (dueno == a.dueno && campo(derivado, 8, 0, vecino) == 1)
        c.agua = fmax(c.agua, campo(derivado, 8, 4, vecino));
    }
    if (a.acuatico) c.agua = fmax(c.agua, campo(derivado, 8, 4, id));
    c.carrona = campo(derivado, 8, 5, id);
    c.pasto = campo(derivado, 8, 6, id);
    c.libre = 100 - campo(derivado, 8, 7, id) + (k == CENTRO ? a.huella : 0);
  }

  const double* indices = paquete + indice;
  double amenaza = 0, mayor = 0, cx = 0, cy = 0, jPresa = 0;
  bool grande = false, contacto = false;
  int presa = -1;
  double hambre = a.hambre * (1 - a.saciedad);
  // La presa se puntúa de forma pura, antes de comparar con la carroña. El orden
  // del índice sigue el de vecinos.ts, incluidos los empates de ranura.
  for (unsigned k = unsigned(a.inicioIndice); k < unsigned(a.finIndice); ++k) {
    int s = int(indices[k]);
    if (s == a.slot) continue;
    const Vecino& v = frente[s];
    double x = v.x - a.x, y = v.y - a.y, d2 = x * x + y * y;
    if (d2 > (a.fertil ? 144 : radio2)) continue;
    bool lejos = d2 > radio2;
    if (lejos && (v.persona || !v.pareja || fabs(x) + fabs(y) > 12)) continue;
    double genetica = 0;
    if (!v.persona) for (int g = 0; g < 11; ++g) genetica += (g == 10 ? 2 : 1) * fabs(a.genes[g] - v.genes[g]);
    bool afin = !v.persona && genetica <= 0.5;
    if (lejos && !afin) continue;
    grande |= v.masa > a.masa;
    if (afin) continue;
    double d = sqrt(d2), dieta = sat(v.carn);
    double peso = (v.persona ? 1 : dieta * dieta) * (v.masa / fmax(a.masa, 1e-9)) / (1 + d);
    if (peso > 0) {
      amenaza += peso; cx += peso * v.x; cy += peso * v.y;
      if (d <= 1.5 && (v.persona || v.carn >= 0.6)) contacto = true;
      if (peso > mayor) { mayor = peso; out.huyeDe = v.uid; }
    }
    if (carnivoro && hambre > 0 && a.hueco > 0 && !v.persona) {
      double persecucion = 50 * a.masa * d * fmax(1.0, v.velocidad / fmax(a.velocidad, 1e-9));
      double riesgo = sat(v.defensa) * (v.masa / fmax(a.masa, 1e-9)) * a.reservaJ;
      double j = fmin(v.masa, a.hueco) * a.jCarne * a.carn - persecucion - riesgo;
      if (j > jPresa) { jPresa = j; presa = s; }
    }
  }

  double h = sat(a.habituacion);
  if (a.alarma > 0.01) h -= h * fmin(1.0, a.alarma);
  else if (grande) h += 0.01 * (1 - sat(a.cautela)) * (1 - h);
  else h -= 0.0001 * h;
  out.habituacion = sat(h);
  out.miedo = sat(a.cautela) * (1 - out.habituacion) * fmax(0.0, amenaza) + fmax(0.0, a.alarma) + fmax(0.0, a.sobresalto);
  bool sedUrgente = a.sed >= 1 - a.sed, hambreUrgente = a.hambreVital > 1 - a.hambreVital;
  if (out.miedo > a.reservaRel && amenaza > 0 && (contacto || (!sedUrgente && !hambreUrgente))) {
    double ax = cx / amenaza, ay = cy / amenaza, lejos2 = -1;
    int mejor = -1;
    for (int k : {CENTRO - L, CENTRO - 1, CENTRO + 1, CENTRO + L}) {
      if (!celdas[k].habitable || celdas[k].libre < a.huella) continue;
      double ex = a.x + dx(k) - ax, ey = a.y + dy(k) - ay, l2 = ex * ex + ey * ey;
      if (l2 > lejos2) { lejos2 = l2; mejor = k; }
    }
    if (mejor >= 0) { mover(out, a, mejor); out.accion = Huida; out.razon = Amenaza; return; }
  }
  out.huyeDe = 0;
  if ((sedUrgente && !contacto) ||
      (a.sed > 0 && (sedUrgente || (a.sed >= hambre && (!a.fertil || a.sed >= a.reservaRel - a.sed))))) {
    int agua = agua_accesible(celdas, a.huella);
    if (agua >= 0) { mover(out, a, agua); out.accion = Beber; out.razon = Agua; return; }
  }
  int pasto = -1, carrona = -1;
  double jPasto = 0, jCarrona = carnivoro ? carronaAqui * a.carn : 0;
  for (int k = 0; k < C; ++k) {
    const auto& c = celdas[k];
    if (!c.habitable || (k != CENTRO && c.libre < a.huella)) continue;
    if (c.pasto > 0) {
      double j = fmin(a.racionPasto, c.pasto * a.jComida) * (1 - a.carn) - 50 * a.masa * c.d;
      if (j > jPasto || (j == jPasto && pasto >= 0 && azar.siguiente() < 0.5)) { jPasto = j; pasto = k; }
    }
    if (carnivoro && k != CENTRO && c.carrona > 0) {
      double j = c.carrona * a.carn - 50 * a.masa * c.d;
      if (j > jCarrona) { jCarrona = j; carrona = k; }
    }
  }
  if (!carnivoro && pasto < 0) jCarrona = carronaAqui * a.carn;
  if (jCarrona >= a.racionCarne) { presa = -1; jPresa = 0; }
  int pareja = -1; double dPareja = INFINITY;
  if (a.fertil) for (unsigned k = unsigned(a.inicioIndice); k < unsigned(a.finIndice); ++k) {
    int s = int(indices[k]);
    if (s == a.slot) continue;
    const auto& v = frente[s];
    if (v.persona || !v.pareja) continue;
    double x = v.x - a.x, y = v.y - a.y, d2 = x * x + y * y;
    if (d2 > 144 || (d2 > radio2 && fabs(x) + fabs(y) > 12)) continue;
    double genetica = 0;
    for (int g = 0; g < 11; ++g) genetica += (g == 10 ? 2 : 1) * fabs(a.genes[g] - v.genes[g]);
    if (genetica > 0.5) continue;
    if (d2 < dPareja || (d2 == dPareja && azar.siguiente() < 0.5)) { pareja = s; dPareja = d2; }
  }
  double comer = pasto >= 0 || presa >= 0 || jCarrona > 0 ? hambre : -1;
  double criar = pareja >= 0 ? a.reservaRel - fmax(a.hambre, a.sed) : -1;
  if (sedUrgente && (comer <= 0 || a.sed > a.hambreVital)) explorar(out, a, celdas, azar, true);
  else if (comer > 0 && comer >= criar) {
    if (jCarrona >= jPasto && jCarrona >= fmin(jPresa, a.racionCarne) && jCarrona > 0) {
      out.accion = Pastar; out.razon = carrona >= 0 ? CarronaCerca : CarronaAqui;
      if (carrona >= 0) mover(out, a, carrona);
    } else if (presa >= 0 && jPresa > jPasto) {
      const auto& v = frente[presa];
      out.accion = Cazar; out.razon = Presa; out.x = int(v.x); out.y = int(v.y); out.presa = v.ref;
    } else if (pasto >= 0) { mover(out, a, pasto); out.accion = Pastar; out.razon = Pasto; }
    else explorar(out, a, celdas, azar, false);
  } else if (criar > 0) {
    const auto& v = frente[pareja];
    out.pareja = v.uid; out.x = int(v.x); out.y = int(v.y);
    out.accion = dPareja <= 2.25 ? Reposo : Explorar; out.razon = Pareja;
  } else if (!(hambre <= 0 && !sedUrgente)) explorar(out, a, celdas, azar, false);
}
