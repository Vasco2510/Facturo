import { useState } from 'react';
import { isValidGS1 } from '../domain/barcode';
import { parsePEN } from '../domain/money';
import { useAuthorizer } from './Authorizer';
import type { Product } from '../domain/types';
import { repo } from '../data';

/**
 * Registrar en la misma caja un código que no existe. Lo autoriza un usuario con «Ver y editar productos»
 * (él mismo si lo tiene, o otro con su PIN) porque fija un precio; la bitácora guarda quién autorizó.
 * Al guardar, el producto entra al carrito.
 */
export function QuickRegister({ barcode, onSaved, onCancel }: { barcode: string; onSaved: (p: Product) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const authorizer = useAuthorizer('registrar_producto');
  const looksNumeric = /^\d{8}$|^\d{12,14}$/.test(barcode);

  async function save() {
    setError(null);
    const priceCents = parsePEN(price);
    if (!name.trim()) return setError('Escribe el nombre');
    if (priceCents == null || priceCents <= 0) return setError('Precio inválido');
    const initial = stock ? Number(stock) : 0;
    if (!Number.isInteger(initial) || initial < 0) return setError('Stock inicial inválido');
    setBusy(true);
    try {
      const auth = await authorizer.check();
      const p = await repo.saveProduct({ barcode, name, priceCents, stock: initial, unit: 'und', active: true, ...(category.trim() ? { category } : {}) }, auth.by, { authorized: true });
      onSaved(p);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card inset quick-register">
      <strong>Registrar el código {barcode}</strong>
      {looksNumeric && !isValidGS1(barcode) && (
        <p className="warn-text">Este código no pasa el dígito verificador. Revisa que se haya leído bien antes de registrarlo.</p>
      )}
      <label className="field">Nombre <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></label>
      <div className="row wrap">
        <label className="field">Precio (S/) <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></label>
        <label className="field">Stock inicial <input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} placeholder="0" /></label>
      </div>
      <label className="field">Categoría (opcional) <input value={category} onChange={(e) => setCategory(e.target.value)} /></label>
      {authorizer.fields}
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="primary" onClick={save} disabled={busy || !authorizer.available}>{busy ? 'Guardando…' : 'Guardar y agregar'}</button>
      </div>
    </div>
  );
}
