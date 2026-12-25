import { useState } from 'react';
import { PackageOpen, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ConfirmDialog, DataTable, EmptyState, Field, MoneyInput, PageHeader, Section, StatCard, StatusBadge, type Column } from './index';
import { formatPEN } from '../../domain/money';

/** Catálogo de los componentes de Facturo con cada estado (bloque 202). Solo desarrollo: `diseno.html`. */

interface Row { id: string; name: string; stock: number; price: number; status: string }
const ROWS: Row[] = [
  { id: '1', name: 'Arroz Costeño 1 kg', stock: 24, price: 520, status: 'activo' },
  { id: '2', name: 'Aceite Primor 1 L', stock: 3, price: 1190, status: 'stock_bajo' },
  { id: '3', name: 'Leche Gloria 400 g', stock: 0, price: 450, status: 'agotado' },
  { id: '4', name: 'Fideos Don Vittorio 500 g', stock: 12, price: 380, status: 'inactivo' },
];
const COLUMNS: Column<Row>[] = [
  { key: 'name', header: 'Producto', cell: (r) => r.name, sortValue: (r) => r.name },
  { key: 'stock', header: 'Stock', cell: (r) => r.stock, sortValue: (r) => r.stock, align: 'right' },
  { key: 'price', header: 'Precio', cell: (r) => formatPEN(r.price), sortValue: (r) => r.price, align: 'right' },
  { key: 'status', header: 'Estado', cell: (r) => <StatusBadge status={r.status} /> },
];

export function DesignCatalog() {
  const [price, setPrice] = useState<number | null>(350);
  const [confirm, setConfirm] = useState<null | 'normal' | 'peligro'>(null);
  const [last, setLast] = useState('ninguna');
  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-8 p-4">
      <PageHeader title="Catálogo de componentes" description="Componentes de Facturo con cada estado, en los colores del tema." actions={<Button><Plus aria-hidden />Nuevo producto</Button>} />

      <Section title="Campos" description="Etiqueta, ayuda y error enlazados.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre" help="Como lo verá el cliente en el ticket.">{(p) => <Input {...p} defaultValue="Arroz Costeño 1 kg" />}</Field>
          <Field label="Código de barras" error="El código debe tener 8, 12 o 13 dígitos">{(p) => <Input {...p} defaultValue="77512" />}</Field>
          <MoneyInput label="Precio de venta" value={price} onChange={setPrice} help={`Guardado: ${price === null ? 'vacío' : `${price} céntimos`}`} rules={{ required: true }} id="precio" />
          <MoneyInput label="Costo (opcional)" value={null} onChange={() => {}} help="Con IGV." id="costo" />
        </div>
      </Section>

      <Section title="Cifras">
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Ventas de hoy" value={formatPEN(48750)} hint="32 tickets" />
          <StatCard label="Margen" value="24 %" tone="ok" hint="Meta 22 %" />
          <StatCard label="Por cobrar" value={formatPEN(12000)} tone="error" hint="3 clientes vencidos" />
        </div>
      </Section>

      <Section title="Estados">
        <div className="flex flex-wrap gap-2">
          {['activo', 'pagado', 'borrador', 'stock_bajo', 'vencido', 'agotado', 'anulado', 'inactivo', 'algo_nuevo'].map((s) => <StatusBadge key={s} status={s} />)}
        </div>
      </Section>

      <Section title="Tabla" description="Toca una cabecera para ordenar.">
        <DataTable rows={ROWS} columns={COLUMNS} rowKey={(r) => r.id} caption="Productos de muestra" />
      </Section>

      <Section title="Vacío">
        <EmptyState icon={<PackageOpen />} title="Aún no hay productos" text="Registra el primero con la cámara o carga la plantilla de bodega." action={<Button variant="outline">Cargar plantilla</Button>} />
        <DataTable rows={[]} columns={COLUMNS} rowKey={(r) => r.id} caption="Sin filas" />
      </Section>

      <Section title="Confirmar" description={`Última confirmación: ${last}`}>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setConfirm('normal')}>Cerrar caja</Button>
          <Button variant="destructive" onClick={() => setConfirm('peligro')}>Anular venta</Button>
        </div>
        <ConfirmDialog open={confirm === 'normal'} title="¿Cerrar la caja?" text="Se guardará el arqueo de este turno." confirmLabel="Cerrar caja" onConfirm={() => setLast('cerrar caja')} onClose={() => setConfirm(null)} />
        <ConfirmDialog open={confirm === 'peligro'} danger title="¿Anular la venta B001-120?" text="El stock vuelve al inventario. No se puede deshacer." confirmLabel="Anular" onConfirm={() => setLast('anular')} onClose={() => setConfirm(null)} />
      </Section>
    </main>
  );
}
