/**
 * Compositor WebGL2 del terreno. El arte de CPU se sube solo cuando cambia la revisión de un trozo,
 * con una cadena de mips elegida en CPU para que el zoom coincida con Canvas2D.
 */

/** `hardware` o `software` si el renderer se reconoce; `unverified` si no; `unavailable` sin contexto; `context-lost` tras perderlo. */
export type GpuStatus = 'hardware' | 'software' | 'unverified' | 'unavailable' | 'context-lost';
/** Raster horneado de un trozo. `tiles` son las casillas por lado (por defecto `canvas.width / 16`). */
export interface TerrainRaster { key: string; revision: number; canvas: HTMLCanvasElement; x: number; y: number; tiles?: number }

/**
 * Nivel de mip para dibujar `texturePx` píxeles de arte en `screenPx` píxeles de pantalla (por lado, sin redondear:
 * todos los trozos de un fotograma eligen el mismo nivel). Es la regla de `textureLod` con `LINEAR_MIPMAP_NEAREST` y
 * ampliación `NEAREST` que usa WebGL2, y la misma que sigue Canvas2D: nivel 0 (vecino más cercano, pixel-art) mientras se
 * reduce menos de √2; después, el nivel más cercano en escala logarítmica, muestreado bilineal. Nunca depende del tiempo
 * ni de un zoom «asentado»: el mismo zoom da el mismo nivel en el mismo fotograma en que se pide.
 */
export function mipLevel(texturePx: number, screenPx: number, maxLevel: number): number {
  if (!(texturePx > 0) || !(screenPx > 0)) return 0;
  const lambda = Math.log2(texturePx / screenPx);
  if (!(lambda >= .5)) return 0;
  return Math.max(0, Math.min(Math.floor(maxLevel), Math.round(lambda)));
}

/** Niveles por debajo del 0 de un lado de `size` px hasta 1 px (128 → 7: 64, 32, 16, 8, 4, 2, 1). */
export function mipCount(width: number, height: number): number {
  let levels = 0, w = width, h = height;
  while (w > 1 || h > 1) { w = Math.max(1, Math.ceil(w / 2)); h = Math.max(1, Math.ceil(h / 2)); levels++; }
  return levels;
}

/**
 * Reduce RGBA (sin premultiplicar, como `getImageData`) a la mitad promediando 2×2 con peso alfa: equivale a promediar
 * en premultiplicado (lo que hacen `generateMipmap` con `UNPACK_PREMULTIPLY_ALPHA_WEBGL` y el lienzo 2D), así un borde
 * transparente (casilla sin conocer) no oscurece el color de su vecina. Un lado impar repite su última fila/columna.
 */
export function downsampleHalf(src: ArrayLike<number>, width: number, height: number): { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } {
  const w = Math.max(1, Math.ceil(width / 2)), h = Math.max(1, Math.ceil(height / 2));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.min(height - 1, y * 2), y1 = Math.min(height - 1, y * 2 + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.min(width - 1, x * 2), x1 = Math.min(width - 1, x * 2 + 1);
      const a = (y0 * width + x0) * 4, b = (y0 * width + x1) * 4, c = (y1 * width + x0) * 4, d = (y1 * width + x1) * 4;
      const aa = src[a + 3]!, ab = src[b + 3]!, ac = src[c + 3]!, ad = src[d + 3]!, alpha = aa + ab + ac + ad, o = (y * w + x) * 4;
      if (alpha === 0) continue;
      // `Uint8ClampedArray` ya redondea al entero más cercano: no se suma ½.
      out[o] = (src[a]! * aa + src[b]! * ab + src[c]! * ac + src[d]! * ad) / alpha;
      out[o + 1] = (src[a + 1]! * aa + src[b + 1]! * ab + src[c + 1]! * ac + src[d + 1]! * ad) / alpha;
      out[o + 2] = (src[a + 2]! * aa + src[b + 2]! * ab + src[c + 2]! * ac + src[d + 2]! * ad) / alpha;
      out[o + 3] = alpha / 4;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Cadena de mips de un lienzo (niveles 1…`levels`), promediada desde el nivel 0 de una vez al hornearlo. `reuse`
 * aporta los lienzos de una cadena anterior del mismo raster (no se crean lienzos nuevos al rehornear). Sin DOM, `[]`.
 */
export function buildMipChain(canvas: HTMLCanvasElement, levels = mipCount(canvas.width, canvas.height), reuse: readonly HTMLCanvasElement[] = []): HTMLCanvasElement[] {
  if (typeof document === 'undefined' || typeof ImageData === 'undefined' || canvas.width === 0 || canvas.height === 0 || levels <= 0) return [];
  let image: { data: Uint8ClampedArray<ArrayBuffer>; width: number; height: number } = { data: canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
  const chain: HTMLCanvasElement[] = [];
  for (let level = 1; level <= levels; level++) {
    image = downsampleHalf(image.data, image.width, image.height);
    const mip = reuse[level - 1] && reuse[level - 1]!.width > 0 ? reuse[level - 1]! : document.createElement('canvas');
    if (mip.width !== image.width || mip.height !== image.height) { mip.width = image.width; mip.height = image.height; }
    const g = mip.getContext('2d')!;
    g.putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
    chain.push(mip);
  }
  for (let i = levels; i < reuse.length; i++) reuse[i]!.width = reuse[i]!.height = 0;
  return chain;
}

/** Bytes de un raster con su cadena de mips completa (≤ 4/3 del nivel 0). */
export function mipBytes(width: number, height: number): number {
  let bytes = 0, w = width, h = height;
  for (;;) { bytes += w * h * 4; if (w <= 1 && h <= 1) return bytes; w = Math.max(1, Math.ceil(w / 2)); h = Math.max(1, Math.ceil(h / 2)); }
}
/** Cámara del fotograma: origen y zoom en mundo, tamaño en CSS px y `dpr` del lienzo WebGL. */
export interface TerrainCamera { x: number; y: number; zoom: number; width: number; height: number; dpr: number; }

/**
 * LRU acotada por número de entradas. `protect` marca las claves que el fotograma actual necesita en pantalla; esas no
 * se expulsan aunque sean las más antiguas. Si lo protegido supera la capacidad, la caché crece temporalmente (solo con
 * entradas protegidas) y vuelve a su tope en cuanto la protección se retira: así un viewport más grande que el tope nominal
 * no expulsa lo que sigue a la vista para reconstruirlo en el fotograma siguiente.
 */
export class BoundedCache<T> {
  private readonly values = new Map<string, T>();
  private protectedKeys: ReadonlySet<string> | null = null;
  constructor(readonly capacity: number, private readonly release: (value: T, key: string) => void) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('Cache capacity must be a positive integer');
  }
  get size(): number { return this.values.size; }
  /** Entradas en orden LRU (de la menos a la más reciente), sin tocar el orden. */
  entries(): IterableIterator<[string, T]> { return this.values.entries(); }
  get(key: string): T | undefined {
    const value = this.values.get(key);
    if (value !== undefined) { this.values.delete(key); this.values.set(key, value); }
    return value;
  }
  /** Sin promover: para medir o recorrer sin cambiar qué se expulsa. */
  peek(key: string): T | undefined { return this.values.get(key); }
  set(key: string, value: T): void {
    const old = this.values.get(key);
    if (old !== undefined && old !== value) this.release(old, key);
    this.values.delete(key); this.values.set(key, value);
    this.trim();
  }
  /** Claves que no se expulsan mientras dure la protección (`null` la retira y devuelve la caché a su tope). */
  protect(keys: ReadonlySet<string> | null): void { this.protectedKeys = keys; this.trim(); }
  delete(key: string): void {
    const value = this.values.get(key);
    if (value === undefined) return;
    this.values.delete(key); this.release(value, key);
  }
  clear(): void { for (const [key, value] of this.values) this.release(value, key); this.values.clear(); this.protectedKeys = null; }
  private trim(): void {
    if (this.values.size <= this.capacity) return;
    const keep = this.protectedKeys;
    if (!keep?.size) {
      while (this.values.size > this.capacity) {
        const oldest = this.values.entries().next().value!;
        this.values.delete(oldest[0]); this.release(oldest[1], oldest[0]);
      }
      return;
    }
    // Se expulsa de la más antigua a la más reciente saltando lo protegido; si todo lo que queda está protegido, se crece.
    let excess = this.values.size - this.capacity;
    const victims: [string, T][] = [];
    for (const entry of this.values) {
      if (excess <= 0) break;
      if (keep.has(entry[0])) continue;
      victims.push(entry); excess--;
    }
    for (const [key, value] of victims) { this.values.delete(key); this.release(value, key); }
  }
}

/** Clasifica el renderer WebGL desenmascarado: software conocido, GPU conocida, o aún sin verificar. */
export function classifyRenderer(label: string): GpuStatus {
  if (/swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(label)) return 'software';
  if (/nvidia|radeon|amd|intel|apple|adreno|mali|powervr|vivante|videocore|tegra/i.test(label)) return 'hardware';
  return 'unverified';
}

/**
 * Lienzo WebGL2 detrás del overlay. Si el contexto es software (y no se permite) o se pierde,
 * `render` no pinta y queda la ruta 2D en caché.
 */
export class GpuTerrain {
  readonly canvas = document.createElement('canvas');
  status: GpuStatus = 'unavailable';
  label = '';
  drawCalls = 0;
  uploads = 0;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private buffer: WebGLBuffer | null = null;
  private rect: WebGLUniformLocation | null = null;
  private viewport: WebGLUniformLocation | null = null;
  private lod: WebGLUniformLocation | null = null;
  private destroyed = false;
  private bytes = 0;
  private readonly textures = new Map<string, { texture: WebGLTexture; revision: number; bytes: number }>();
  private readonly lost = (event: Event): void => {
    event.preventDefault(); this.status = 'context-lost'; this.program = null; this.buffer = null;
    this.textures.clear(); this.bytes = 0; this.canvas.style.visibility = 'hidden';
  };
  private readonly restored = (): void => { if (!this.destroyed) this.initialize(); };

  constructor(overlay: HTMLCanvasElement, private readonly allowSoftware = false) {
    this.canvas.dataset.renderer = 'webgl2-terrain';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;image-rendering:pixelated;visibility:hidden';
    overlay.before(this.canvas);
    this.canvas.addEventListener('webglcontextlost', this.lost);
    this.canvas.addEventListener('webglcontextrestored', this.restored);
    try { this.gl = this.canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); this.initialize(); }
    catch { this.status = 'unavailable'; }
  }

  get active(): boolean { return this.program !== null && this.status !== 'context-lost'; }
  get textureCount(): number { return this.textures.size; }
  /** Bytes de las texturas vivas, con su cadena de mips. */
  get textureBytes(): number { return this.bytes; }

  private initialize(): void {
    const gl = this.gl;
    if (!gl) return;
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    this.label = extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : '';
    this.status = classifyRenderer(this.label);
    // WebGL por software añade un compositor sin GPU física: se queda la ruta 2D en caché.
    if (this.status === 'software' && !this.allowSoftware) return;
    const program = gl.createProgram();
    if (!program) { this.status = 'unavailable'; return; }
    const sources = [
      [gl.VERTEX_SHADER, '#version 300 es\nin vec2 position; uniform vec4 rect; uniform vec2 viewport; out vec2 uv; void main(){uv=position;vec2 p=rect.xy+position*rect.zw;gl_Position=vec4(p.x/viewport.x*2.-1.,1.-p.y/viewport.y*2.,0.,1.);}'],
      // El nivel de mip lo elige la CPU con `mipLevel` (la misma regla que Canvas2D), no las derivadas de pantalla.
      [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float; in vec2 uv; uniform sampler2D terrain; uniform float lod; out vec4 color; void main(){color=textureLod(terrain,uv,lod);}'],
    ] as const;
    for (const [kind, source] of sources) {
      const shader = gl.createShader(kind);
      if (!shader) { gl.deleteProgram(program); this.status = 'unavailable'; return; }
      gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(program, shader); gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); this.status = 'unavailable'; return; }
    const buffer = gl.createBuffer();
    if (!buffer) { gl.deleteProgram(program); this.status = 'unavailable'; return; }
    this.program = program; this.buffer = buffer;
    gl.useProgram(program); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0,0, 1,0, 0,1, 0,1, 1,0, 1,1]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    this.rect = gl.getUniformLocation(program, 'rect'); this.viewport = gl.getUniformLocation(program, 'viewport'); this.lod = gl.getUniformLocation(program, 'lod');
    gl.uniform1i(gl.getUniformLocation(program, 'terrain'), 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.canvas.style.visibility = 'visible';
  }

  drop(key: string): void {
    const item = this.textures.get(key);
    if (item) { this.gl?.deleteTexture(item.texture); this.textures.delete(key); this.bytes -= item.bytes; }
  }

  /**
   * Sube el raster (nivel 0) y genera su cadena de mips en la textura ya enlazada. Solo si ambas llamadas terminan sin
   * error se registran la revisión y los bytes; un lienzo 0×0 (liberado por la caché o sin dimensiones aún) devuelve `false`
   * sin tocar la textura, de modo que se reintenta cuando el lienzo recupera tamaño. Un solo `getError` (llamada síncrona
   * al proceso de GPU) cubre las dos: si `texImage2D` falla, `generateMipmap` sobre un nivel 0 incompleto también falla.
   */
  private upload(gl: WebGL2RenderingContext, item: { revision: number; bytes: number }, chunk: TerrainRaster): boolean {
    const { width, height } = chunk.canvas;
    if (!(width > 0 && height > 0)) return false;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, chunk.canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    if (gl.getError() !== gl.NO_ERROR) return false;
    this.bytes -= item.bytes; item.bytes = mipBytes(width, height); this.bytes += item.bytes;
    item.revision = chunk.revision; this.uploads++;
    return true;
  }

  /** Dibuja los trozos visibles. `false` si WebGL no está activo o no se puede crear una textura. */
  render(chunks: readonly TerrainRaster[], camera: TerrainCamera): boolean {
    this.drawCalls = 0;
    if (!this.active || !this.gl) return false;
    const gl = this.gl;
    const width = Math.round(camera.width * camera.dpr), height = Math.round(camera.height * camera.dpr);
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
    gl.viewport(0, 0, width, height); gl.clearColor(59/255,66/255,51/255,1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program); gl.uniform2f(this.viewport, width, height);
    for (const chunk of chunks) {
      const spanX = chunk.tiles ?? chunk.canvas.width / 16, spanY = chunk.tiles ?? chunk.canvas.height / 16;
      const x = Math.round((camera.width/2 + (chunk.x-camera.x)*camera.zoom)*camera.dpr);
      const y = Math.round((camera.height/2 + (chunk.y-camera.y)*camera.zoom)*camera.dpr);
      const endX = Math.round((camera.width/2 + (chunk.x+spanX-camera.x)*camera.zoom)*camera.dpr);
      const endY = Math.round((camera.height/2 + (chunk.y+spanY-camera.y)*camera.zoom)*camera.dpr);
      // Un rectángulo degenerado (trozo de menos de un píxel, o lienzo liberado) no se sube ni se dibuja.
      if (endX < 0 || endY < 0 || x > width || y > height || endX <= x || endY <= y) continue;
      if (!(chunk.canvas.width > 0 && chunk.canvas.height > 0)) continue;
      let item = this.textures.get(chunk.key);
      if (!item) {
        const texture = gl.createTexture();
        if (!texture) { this.status = 'unavailable'; this.program = null; this.canvas.style.visibility = 'hidden'; return false; }
        item = { texture, revision: -1, bytes: 0 }; this.textures.set(chunk.key, item);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        // Mipmaps reales. Al reducir, bilineal dentro del nivel que fija `lod`; al ampliar, vecino más cercano (pixel-art).
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else gl.bindTexture(gl.TEXTURE_2D, item.texture);
      // Una subida fallida no queda registrada: se reintenta en el fotograma siguiente y, mientras, no se dibuja una textura
      // incompleta (WebGL la muestrea negra opaca).
      if (item.revision !== chunk.revision && !this.upload(gl, item, chunk)) continue;
      // Escala sin redondear (igual para todos los trozos del fotograma): ningún trozo elige un nivel distinto por medio píxel.
      const level = mipLevel(chunk.canvas.width, spanX * camera.zoom * camera.dpr, mipCount(chunk.canvas.width, chunk.canvas.height));
      gl.uniform1f(this.lod, level);
      gl.uniform4f(this.rect, x, y, endX-x, endY-y); gl.drawArrays(gl.TRIANGLES, 0, 6); this.drawCalls++;
    }
    return true;
  }

  /** Suelta texturas, programa y contexto, y quita el lienzo. */
  destroy(): void {
    this.destroyed = true;
    this.canvas.removeEventListener('webglcontextlost', this.lost); this.canvas.removeEventListener('webglcontextrestored', this.restored);
    for (const key of this.textures.keys()) this.drop(key);
    this.gl?.deleteBuffer(this.buffer); this.gl?.deleteProgram(this.program);
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext(); this.gl = null; this.program = null;
    this.canvas.width = this.canvas.height = 0; this.canvas.remove();
  }
}
