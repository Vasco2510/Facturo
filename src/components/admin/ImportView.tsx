import { useEffect, useState } from 'react';
import { repo } from '../../data';
import type { Product } from '../../domain/types';
import { ImportProducts } from './ImportProducts';

/** Vitrina › Importar: alta en lote desde un CSV (antes estaba dentro de Productos). */
export function ImportView({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const reload = () => repo.listProducts().then(setProducts);
  useEffect(() => {
    void reload();
  }, []);
  if (!products) return <p className="muted">Cargando…</p>;
  return (
    <>
      <ImportProducts products={products} user={user} onDone={(n) => { setNotice(`Importados ${n} productos`); void reload(); }} />
      {notice && <p className="ok">{notice}</p>}
    </>
  );
}
