import { describe, expect, it } from 'vitest';
import { cleanBackupPhotos, fitPhoto, normalizePhoto, photoFileProblem, photoKey } from './productPhoto';

const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

describe('fotos de productos: validación', () => {
  it('valida tipo y tamaño del archivo', () => {
    expect(photoFileProblem({ type: 'image/jpeg', size: 3_000_000 })).toBeNull();
    expect(photoFileProblem({ type: 'image/png', size: 2000 })).toBeNull();
    expect(photoFileProblem({ type: 'image/webp', size: 2000 })).toBeNull();
    expect(photoFileProblem({ type: 'image/svg+xml', size: 2000 })).toMatch(/Formato/);
    expect(photoFileProblem({ type: 'image/gif', size: 2000 })).toMatch(/Formato/);
    expect(photoFileProblem({ type: 'application/pdf', size: 2000 })).toMatch(/Formato/);
    expect(photoFileProblem({ type: 'image/jpeg', size: 11 * 1024 * 1024 })).toMatch(/10 MB/);
    expect(photoFileProblem({ type: 'image/jpeg', size: 0 })).toMatch(/vacío/);
  });

  it('reduce a máx. 512 px manteniendo la proporción y sin agrandar', () => {
    expect(fitPhoto(4000, 3000)).toEqual({ width: 512, height: 384 });
    expect(fitPhoto(1080, 1920)).toEqual({ width: 288, height: 512 });
    expect(fitPhoto(300, 200)).toEqual({ width: 300, height: 200 });
  });

  it('solo guarda imágenes en base64 bajo el tope', () => {
    expect(normalizePhoto(JPG)).toBe(JPG);
    expect(normalizePhoto('data:image/png;base64,iVBORw0KGgo=')).not.toBeNull();
    expect(normalizePhoto('data:image/webp;base64,UklGRg==')).not.toBeNull();
    expect(normalizePhoto('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(normalizePhoto('https://ejemplo.com/foto.jpg')).toBeNull();
    expect(normalizePhoto('javascript:alert(1)')).toBeNull();
    expect(normalizePhoto(null)).toBeNull();
    expect(normalizePhoto(42)).toBeNull();
    expect(normalizePhoto('data:image/jpeg;base64,' + 'A'.repeat(300_000))).toBeNull();
  });

  it('la clave de cada foto es aparte del estado', () => {
    expect(photoKey('p1')).toBe('pos-app/photos/p1');
    expect(photoKey('p1').startsWith('pos-app/state/')).toBe(false);
  });

  it('del respaldo solo toma fotos válidas de productos que existen', () => {
    expect(cleanBackupPhotos({ p1: JPG, p2: 'malo', fantasma: JPG }, ['p1', 'p2'])).toEqual({ p1: JPG });
    expect(cleanBackupPhotos(undefined, ['p1'])).toEqual({});
    expect(cleanBackupPhotos([JPG], ['0'])).toEqual({});
    expect(cleanBackupPhotos('x', ['p1'])).toEqual({});
  });
});
