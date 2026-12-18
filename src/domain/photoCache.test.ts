import { describe, expect, it } from 'vitest';
import { PhotoCache } from './photoCache';

const JPG = 'data:image/jpeg;base64,AAAA';

/** Lector de prueba: cuenta las lecturas y deja resolverlas a mano. */
function fakeLoader(photos: Record<string, string | null>) {
  const calls: string[] = [];
  const waiting: (() => void)[] = [];
  let hold = false;
  const loader = (id: string) => {
    calls.push(id);
    const value = id in photos ? photos[id] : null;
    if (id === 'roto') return Promise.reject(new Error('sin acceso'));
    if (!hold) return Promise.resolve(value);
    return new Promise<string | null>((res) => waiting.push(() => res(value)));
  };
  return {
    loader,
    calls,
    hold: () => void (hold = true),
    release: () => waiting.splice(0).forEach((f) => f()),
  };
}

describe('caché de fotos (bloque 121)', () => {
  it('no lee nada hasta que se pide una foto', () => {
    const f = fakeLoader({ a: JPG });
    const cache = new PhotoCache(f.loader);
    expect(cache.peek('a')).toBeUndefined();
    expect(f.calls).toEqual([]);
  });

  it('lee una vez y después la da de memoria', async () => {
    const f = fakeLoader({ a: JPG });
    const cache = new PhotoCache(f.loader);
    expect(await cache.load('a')).toBe(JPG);
    expect(cache.peek('a')).toBe(JPG);
    expect(await cache.load('a')).toBe(JPG);
    expect(f.calls).toEqual(['a']);
  });

  it('recuerda que un producto no tiene foto', async () => {
    const f = fakeLoader({});
    const cache = new PhotoCache(f.loader);
    expect(await cache.load('b')).toBeNull();
    expect(cache.peek('b')).toBeNull();
    await cache.load('b');
    expect(f.calls).toEqual(['b']);
  });

  it('varias partes que piden la misma foto a la vez comparten una lectura', async () => {
    const f = fakeLoader({ a: JPG });
    f.hold();
    const cache = new PhotoCache(f.loader);
    const both = Promise.all([cache.load('a'), cache.load('a'), cache.load('a')]);
    f.release();
    expect(await both).toEqual([JPG, JPG, JPG]);
    expect(f.calls).toEqual(['a']);
  });

  it('si la lectura falla da null, no lo recuerda y vuelve a intentar', async () => {
    const f = fakeLoader({});
    const cache = new PhotoCache(f.loader);
    expect(await cache.load('roto')).toBeNull();
    expect(cache.peek('roto')).toBeUndefined();
    await cache.load('roto');
    expect(f.calls).toEqual(['roto', 'roto']);
  });

  it('olvidar una foto (se cambió) obliga a leerla de nuevo', async () => {
    const photos: Record<string, string | null> = { a: JPG };
    const f = fakeLoader(photos);
    const cache = new PhotoCache(f.loader);
    await cache.load('a');
    photos.a = 'data:image/png;base64,BBBB';
    cache.forget('a');
    expect(cache.peek('a')).toBeUndefined();
    expect(await cache.load('a')).toBe('data:image/png;base64,BBBB');
    expect(f.calls).toEqual(['a', 'a']);
  });

  it('una lectura que termina después de olvidar no deja la foto vieja en memoria', async () => {
    const f = fakeLoader({ a: JPG });
    f.hold();
    const cache = new PhotoCache(f.loader);
    const old = cache.load('a');
    cache.forget();
    const fresh = cache.load('a');
    f.release();
    await Promise.all([old, fresh]);
    // La lectura nueva sí queda (empezó después de olvidar); la vieja no pisa nada ni borra la nueva.
    expect(cache.peek('a')).toBe(JPG);
    expect(f.calls).toEqual(['a', 'a']);
  });

  it('con tope, suelta la foto usada hace más tiempo', async () => {
    const f = fakeLoader({ a: JPG, b: JPG, c: JPG });
    const cache = new PhotoCache(f.loader, 2);
    await cache.load('a');
    await cache.load('b');
    await cache.load('a'); // «a» vuelve a usarse: la más vieja es «b»
    await cache.load('c');
    expect(cache.size).toBe(2);
    expect(cache.peek('b')).toBeUndefined();
    expect(cache.peek('a')).toBe(JPG);
    expect(cache.peek('c')).toBe(JPG);
  });
});
