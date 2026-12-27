import { useEffect, useState, type RefObject } from 'react';
import { parseCashInput, showsResults } from '../domain/cashSearch';
import { formatPEN } from '../domain/money';
import { productLabel } from '../domain/productProfile';
import { searchProducts } from '../domain/search';
import type { Product } from '../domain/types';
import { Ico } from './Ico';
import { ProductThumb } from './ProductThumb';

/**
 * Bloque 259: un solo campo en la Caja. El lector USB escribe el código y Enter; el vendedor escribe el nombre, la
 * categoría o la presentación («leche 1 litro») y elige de la lista. «Escanear» abre (o cierra) la cámara.
 */
export function CashSearch({
  inputRef,
  products,
  cameraOpen,
  onCode,
  onPick,
  onScan,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  products: Product[];
  cameraOpen: boolean;
  onCode: (code: string, qty?: number) => void;
  onPick: (product: Product, qty?: number) => void;
  onScan: () => void;
}) {
  const [value, setValue] = useState('');
  const [active, setActive] = useState(0);
  const parsed = parseCashInput(value);
  const results = parsed?.kind === 'texto' ? searchProducts(products, parsed.query) : [];
  const open = showsResults(value);

  // El campo queda listo para el lector apenas se abre la Caja (como el campo de código de antes).
  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);

  function pick(p: Product) {
    onPick(p, parsed?.qty);
    setValue('');
    setActive(0);
    inputRef.current?.focus();
  }

  return (
    <form
      className="scan-input cash-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (!parsed) return;
        if (parsed.kind === 'codigo') onCode(parsed.code, parsed.qty);
        else if (results[active] ?? results[0]) return pick(results[active] ?? results[0]);
        // Un texto sin resultados se trata como código (algunos QR traen letras): «no registrado» ofrece registrarlo.
        else onCode(parsed.query.replace(/\s+/g, ''), parsed.qty);
        setValue('');
        setActive(0);
      }}
    >
      <input
        ref={inputRef}
        type="search"
        enterKeyHint="search"
        autoComplete="off"
        placeholder="Escanea o busca: nombre, 1 L, 500 g…"
        aria-label="Código de barras, nombre, categoría o tamaño del producto"
        data-scan-field
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setValue('');
            return;
          }
          if (!open || !results.length) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((i) => Math.min(results.length - 1, i + 1));
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(0, i - 1));
          }
        }}
      />
      <button type="button" className={cameraOpen ? '' : 'primary'} onClick={onScan} aria-pressed={cameraOpen}>
        {cameraOpen ? 'Cerrar cámara' : <><Ico name="escanear" /> Escanear</>}
      </button>
      {open && (
        <ul className="results cash-search-results" id="cash-search-results" aria-label="Productos encontrados">
          {results.map((p, i) => (
            <li key={p.id}>
              <button type="button" tabIndex={-1} className={i === active ? 'active' : ''} aria-current={i === active ? 'true' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                <ProductThumb productId={p.id} name={productLabel(p)} size="sm" />
                <span className="result-name">{productLabel(p)}{p.category ? <small className="muted"> · {p.category}</small> : null}</span>
                <strong>{formatPEN(p.priceCents)}</strong>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="muted">Sin resultados para «{parsed?.kind === 'texto' ? parsed.query : value}». Enter lo busca como código.</li>}
        </ul>
      )}
    </form>
  );
}
