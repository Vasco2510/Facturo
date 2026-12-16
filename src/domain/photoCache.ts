/**
 * Caché en memoria de las fotos de productos (bloque 121). Carga perezosa: una foto se lee solo cuando una
 * pantalla la pide (línea del carrito, resultado de la búsqueda, tecla rápida), una sola vez por producto
 * aunque la pidan varias partes a la vez, y queda en memoria para la próxima. Al abrir la Caja no se lee nada.
 * Sin React ni navegador: el lector se recibe por parámetro.
 */
export type PhotoLoader = (productId: string) => Promise<string | null>;

/** Tope de fotos en memoria (una foto pesa ~30-80 mil caracteres: 200 ≈ 10-15 MB en el peor caso). */
export const PHOTO_CACHE_MAX = 200;

export class PhotoCache {
  /** Lo ya leído; `null` = el producto no tiene foto (también se recuerda, para no volver a preguntar). */
  private readonly known = new Map<string, string | null>();
  private readonly pending = new Map<string, Promise<string | null>>();
  /** Sube cada vez que se olvida algo: una lectura que termina después de olvidar no se guarda. */
  private epoch = 0;

  constructor(
    private readonly loader: PhotoLoader,
    private readonly max = PHOTO_CACHE_MAX,
  ) {}

  /** Lo que hay en memoria: la foto, `null` si no tiene, o `undefined` si aún no se leyó. No lee nada. */
  peek(productId: string): string | null | undefined {
    return this.known.get(productId);
  }

  /** Lee la foto (o la da de memoria). Varias llamadas a la vez comparten una sola lectura. Nunca rechaza. */
  load(productId: string): Promise<string | null> {
    if (this.known.has(productId)) {
      const photo = this.known.get(productId)!;
      this.touch(productId, photo);
      return Promise.resolve(photo);
    }
    const running = this.pending.get(productId);
    if (running) return running;
    const epoch = this.epoch;
    const p = this.loader(productId).then(
      (photo) => {
        this.done(productId, p);
        const value = photo ?? null;
        if (epoch === this.epoch) this.touch(productId, value);
        return value;
      },
      () => {
        // Si la lectura falla no se recuerda: la próxima vez se intenta de nuevo.
        this.done(productId, p);
        return null;
      },
    );
    this.pending.set(productId, p);
    return p;
  }

  /** Olvida la foto de un producto (al cambiarla o quitarla) o, sin id, todas (al restaurar un respaldo). */
  forget(productId?: string): void {
    this.epoch++;
    if (productId === undefined) {
      this.known.clear();
      this.pending.clear();
    } else {
      this.known.delete(productId);
      this.pending.delete(productId);
    }
  }

  get size(): number {
    return this.known.size;
  }

  /** Quita la lectura en curso solo si es esta (tras olvidar puede haber empezado otra del mismo producto). */
  private done(productId: string, p: Promise<string | null>): void {
    if (this.pending.get(productId) === p) this.pending.delete(productId);
  }

  /** Guarda como la más reciente y, si pasa del tope, suelta la usada hace más tiempo. */
  private touch(productId: string, photo: string | null): void {
    this.known.delete(productId);
    this.known.set(productId, photo);
    while (this.known.size > this.max) {
      const oldest = this.known.keys().next().value as string;
      this.known.delete(oldest);
    }
  }
}
