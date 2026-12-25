import { productLabel, labelOrId } from '../../domain/productProfile';
import { useEffect, useMemo, useState } from 'react';
import { localDayKey } from '../../domain/closing';
import { formatPEN, parsePEN } from '../../domain/money';
import { isPromotionOn, promotionLabel, promotionProblem, type Promotion, type PromotionInput } from '../../domain/promotions';
import type { Product } from '../../domain/types';
import { repo } from '../../data';

const empty = { productId: '', kind: 'nxm' as Promotion['kind'], n: '3', m: '2', price: '', from: '', to: '' };

/** Admin › Promociones: "lleva N, paga M" y "N por S/ X". La caja las aplica sola. */
export function PromotionsView({ user }: { user: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [promos, setPromos] = useState<Promotion[]>([]);
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<Promotion | null>(null);
  const [filter, setFilter] = useState('');
  const [msg, setMsg] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const reload = () => Promise.all([repo.listProducts(), repo.listPromotions()]).then(([p, pr]) => {
    setProducts(p);
    setPromos(pr);
  });
  useEffect(() => {
    void reload();
  }, []);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const units = products.filter((p) => p.active && p.unit === 'und').sort((a, b) => a.name.localeCompare(b.name));
  const q = filter.trim().toLowerCase();
  const options = q ? units.filter((p) => productLabel(p).toLowerCase().includes(q) || p.barcode.includes(q) || p.id === form.productId) : units;
  const today = localDayKey(new Date().toISOString());

  function toInput(): PromotionInput | string {
    const n = Number(form.n);
    const base = { productId: form.productId, kind: form.kind, n, active: editing ? editing.active : true, ...(form.from ? { from: form.from } : {}), ...(form.to ? { to: form.to } : {}) };
    if (form.kind === 'nxm') return { ...base, m: Number(form.m) };
    const price = parsePEN(form.price);
    if (price === null) return 'Escribe el precio del grupo';
    return { ...base, priceCents: price };
  }

  async function save() {
    setMsg(null);
    const input = toInput();
    if (typeof input === 'string') return setMsg({ text: input, kind: 'error' });
    const problem = promotionProblem(input, byId.get(input.productId));
    if (problem) return setMsg({ text: problem, kind: 'error' });
    try {
      await repo.savePromotion(editing ? { ...input, id: editing.id } : input, user);
      setMsg({ text: editing ? 'Promoción actualizada.' : 'Promoción creada. La caja ya la aplica.', kind: 'ok' });
      setForm(empty);
      setEditing(null);
      await reload();
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : String(e), kind: 'error' });
    }
  }

  async function toggle(p: Promotion) {
    const { id, createdBy: _c, createdAt: _a, ...rest } = p;
    await repo.savePromotion({ ...rest, id, active: !p.active }, user);
    await reload();
  }

  function edit(p: Promotion) {
    setEditing(p);
    setForm({ productId: p.productId, kind: p.kind, n: String(p.n), m: String(p.m ?? 2), price: p.priceCents ? (p.priceCents / 100).toFixed(2) : '', from: p.from ?? '', to: p.to ?? '' });
  }

  const product = byId.get(form.productId);
  return (
    <section className="promotions">
      <form className="card" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h3>{editing ? 'Editar promoción' : 'Nueva promoción'}</h3>
        <div className="row wrap">
          <input placeholder="Filtrar productos" aria-label="Filtrar productos" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <select aria-label="Producto" value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })}>
            <option value="">Elige un producto por unidad…</option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>{productLabel(p)} ({formatPEN(p.priceCents)})</option>
            ))}
          </select>
        </div>
        <div className="row wrap">
          <label><input type="radio" checked={form.kind === 'nxm'} onChange={() => setForm({ ...form, kind: 'nxm' })} /> Lleva N, paga M</label>
          <label><input type="radio" checked={form.kind === 'nforx'} onChange={() => setForm({ ...form, kind: 'nforx' })} /> N por S/ X</label>
        </div>
        <div className="row wrap">
          <label className="field">Lleva <input type="number" min={2} max={100} value={form.n} onChange={(e) => setForm({ ...form, n: e.target.value })} /></label>
          {form.kind === 'nxm' ? (
            <label className="field">Paga <input type="number" min={1} value={form.m} onChange={(e) => setForm({ ...form, m: e.target.value })} /></label>
          ) : (
            <label className="field">Por S/ <input inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
          )}
          <label className="field">Desde <input type="date" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} /></label>
          <label className="field">Hasta <input type="date" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} /></label>
        </div>
        {product && form.kind === 'nxm' && Number(form.n) > Number(form.m) && (
          <p className="muted">Ejemplo: {form.n} × {productLabel(product)} cuestan {formatPEN(product.priceCents * Number(form.m))} en vez de {formatPEN(product.priceCents * Number(form.n))}.</p>
        )}
        <p className="muted">Sin fechas, rige desde hoy y hasta que la desactives. No se suma a un descuento manual.</p>
        {msg && <p className={msg.kind}>{msg.text}</p>}
        <div className="row end">
          {editing && <button type="button" onClick={() => { setEditing(null); setForm(empty); }}>Cancelar</button>}
          <button type="submit" className="primary">{editing ? 'Guardar cambios' : 'Crear promoción'}</button>
        </div>
      </form>

      <h3>Promociones</h3>
      {promos.length === 0 && <p className="muted">Todavía no hay promociones.</p>}
      <ul className="promo-list">
        {promos.map((p) => {
          const on = isPromotionOn(p, today);
          return (
            <li key={p.id} className={on ? '' : 'muted'}>
              <span>
                <strong>{labelOrId(byId.get(p.productId), 'Producto')}</strong>: {promotionLabel(p)}
                <small> · {p.from || p.to ? `${p.from ?? '…'} a ${p.to ?? '…'}` : 'sin fechas'} · {on ? 'vigente hoy' : p.active ? 'fuera de fecha' : 'desactivada'}</small>
              </span>
              <span className="row">
                <button type="button" onClick={() => edit(p)}>Editar</button>
                <button type="button" onClick={() => void toggle(p)}>{p.active ? 'Desactivar' : 'Activar'}</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
