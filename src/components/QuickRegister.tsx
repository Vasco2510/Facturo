import { useState } from 'react';
import { isValidGS1 } from '../domain/barcode';
import { parsePEN } from '../domain/money';
import { requireAdminPin } from '../data/adminPin';
import type { Product } from '../domain/types';
import { repo } from '../data';

/**
 * Registrar en la misma caja un código que no existe. Pide el PIN de administrador porque fija un precio.
 * Al guardar, el producto entra al carrito.
 */
export function QuickRegister({ barcode, user, onSaved, onCancel }: { barcode: string; user: string; onSaved: (p: Product) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('');
  const [category, setCategory] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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
      await requireAdminPin(pin);
      const p = await repo.saveProduct({ barcode, name, priceCents, stock: initial, unit: 'und', active: true, ...(category.trim() ? { category } : {}) }, user);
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
      <label className="field">PIN de administrador <input type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} /></label>
      {error && <p className="error">{error}</p>}
      <div className="row end">
        <button type="button" onClick={onCancel} disabled={busy}>Cancelar</button>
        <button type="button" className="primary" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar y agregar'}</button>
      </div>
    </div>
  );
}
