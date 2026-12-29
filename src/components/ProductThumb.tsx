import { useEffect, useState } from 'react';
import { productPhotos } from '../data';
import { Ico } from './Ico';

/**
 * Miniatura de un producto en la Caja (bloque 121): carrito, búsqueda por nombre y teclas rápidas.
 * Carga perezosa: pide la foto solo cuando se dibuja y la toma de memoria si ya se leyó. Sin foto, un 📦.
 */
export function ProductThumb({ productId, name, size = 'md' }: { productId: string; name: string; size?: 'sm' | 'md' }) {
  const [photo, setPhoto] = useState<string | null | undefined>(() => productPhotos.peek(productId));

  useEffect(() => {
    let alive = true;
    const known = productPhotos.peek(productId);
    setPhoto(known);
    if (known === undefined) productPhotos.load(productId).then((p) => alive && setPhoto(p));
    return () => {
      alive = false;
    };
  }, [productId]);

  return (
    <span className={`product-thumb product-thumb-${size}`} aria-hidden={photo ? undefined : true}>
      {photo ? <img src={photo} alt={`Foto de ${name}`} loading="lazy" decoding="async" /> : <span className="product-thumb-empty"><Ico name="paquete" /></span>}
    </span>
  );
}
