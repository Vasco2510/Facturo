import { createOffLookup, isOffImageUrl, type ProductLookup } from '../domain/productLookup';
import { resizeProductPhoto } from '../settings/resizeLogo';

/** Adaptador activo de la base pública de productos (Open Food Facts). Solo se usa si Configuración lo enciende. */
export const productLookup: ProductLookup = createOffLookup();

/**
 * Baja la foto de la base pública y la deja del tamaño de las fotos de producto. Solo se llama cuando la persona
 * confirma («Traer la foto»); nunca sola.
 */
export async function downloadLookupPhoto(url: string): Promise<string> {
  if (!isOffImageUrl(url)) throw new Error('La foto no viene de la base pública');
  const res = await fetch(url);
  if (!res.ok) throw new Error('No se pudo bajar la foto');
  const blob = await res.blob();
  return resizeProductPhoto(new File([blob], 'foto.jpg', { type: blob.type || 'image/jpeg' }));
}
