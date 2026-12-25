import { useEffect, useState } from 'react';
import { suggestedSuppliers, type Supplier } from '../../domain/suppliers';
import { repo } from '../../data';

interface Form {
  id: string;
  name: string;
  phone: string;
  note: string;
  leadDays: string;
}
const empty: Form = { id: '', name: '', phone: '', note: '', leadDays: '' };

/** Admin › Inventario › Proveedores: lista editable, con sugerencias sacadas de las recepciones. */
export function SuppliersView({ user }: { user: string }) {
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [suggested, setSuggested] = useState<{ name: string; receipts: number }[]>([]);
  const [form, setForm] = useState<Form>(empty);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = async () => {
    const [list, movements] = await Promise.all([repo.listSuppliers(), repo.listMovements(undefined, 1_000_000)]);
    setSuppliers(list);
    setSuggested(suggestedSuppliers(list, movements));
  };
  useEffect(() => {
    reload();
  }, []);

  async function save(input: Partial<Form> & { name: string }) {
    setError(null);
    const days = input.leadDays?.trim();
    if (days && !/^\d+$/.test(days)) return setError('Los días de entrega son un número entero');
    try {
      const saved = await repo.saveSupplier({ ...(input.id ? { id: input.id } : {}), name: input.name, phone: input.phone, note: input.note, ...(days ? { leadDays: Number(days) } : {}) }, user);
      setNotice(`${input.id ? 'Actualizado' : 'Agregado'}: ${saved.name}`);
      setForm(empty);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(s: Supplier) {
    if (!confirm(`¿Quitar a "${s.name}" de la lista? Sus recepciones no cambian; los productos que lo tenían quedan sin proveedor habitual.`)) return;
    await repo.deleteSupplier(s.id, user);
    setNotice(`Quitado: ${s.name}`);
    await reload();
  }

  if (!suppliers) return <p className="muted">Cargando…</p>;
  return (
    <div className="suppliers">
      <form
        className="row wrap"
        onSubmit={(e) => {
          e.preventDefault();
          save(form);
        }}
      >
        <input aria-label="Nombre del proveedor" placeholder="Nombre del proveedor" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input aria-label="Teléfono (opcional)" placeholder="Teléfono (opcional)" inputMode="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        <input aria-label="Nota (opcional)" placeholder="Nota (opcional): días de visita, contacto…" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        <input aria-label="Días que tarda en entregar (opcional)" placeholder="Días que tarda en entregar (opcional)" inputMode="numeric" value={form.leadDays} onChange={(e) => setForm({ ...form, leadDays: e.target.value })} />
        {form.id && <button type="button" onClick={() => setForm(empty)}>Cancelar</button>}
        <button type="submit" className="primary">{form.id ? 'Guardar cambios' : 'Agregar proveedor'}</button>
      </form>
      {error && <p className="error">{error}</p>}
      {notice && <p className="ok">{notice}</p>}
      {suggested.length > 0 && (
        <div className="card">
          <p><strong>De tus recepciones</strong> <small className="muted">(nombres que ya usaste y no están en la lista)</small></p>
          <ul className="plain">
            {suggested.map((s) => (
              <li key={s.name} className="row">
                <span>{s.name} <small className="muted">· {s.receipts} {s.receipts === 1 ? 'recepción' : 'recepciones'}</small></span>
                <button type="button" onClick={() => save({ name: s.name })}>Agregar</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {suppliers.length === 0 ? (
        <p className="muted">Aún no hay proveedores. Con ellos, "Por reponer" arma un pedido para cada uno.</p>
      ) : (
        <table>
          <thead><tr><th>Proveedor</th><th>Teléfono</th><th>Entrega</th><th>Nota</th><th /></tr></thead>
          <tbody>
            {suppliers.map((s) => (
              <tr key={s.id}>
                <td>{s.name}</td>
                <td>{s.phone ?? ''}</td>
                <td>{s.leadDays != null ? `${s.leadDays} ${s.leadDays === 1 ? 'día' : 'días'}` : ''}</td>
                <td><small>{s.note ?? ''}</small></td>
                <td className="row end">
                  <button type="button" onClick={() => setForm({ id: s.id, name: s.name, phone: s.phone ?? '', note: s.note ?? '', leadDays: s.leadDays != null ? String(s.leadDays) : '' })}>Editar</button>
                  <button type="button" onClick={() => remove(s)} aria-label={`Quitar ${s.name}`}>✕</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
