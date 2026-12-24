import { useState } from 'react';
import { ALLOWED_PHOTO_TYPES } from '../../domain/productPhoto';
import { resizeProductPhoto } from '../../settings/resizeLogo';
import { Ico } from '../Ico';

/** Foto elegida en el formulario; se guarda recién con «Guardar» (solo si `changed`). */
export interface PhotoDraft {
  value: string | null;
  changed: boolean;
  /** Producto al que pertenece la foto cargada (evita mezclar si se cambia rápido de producto). */
  forId?: string;
}

/** Foto del producto (bloque 112): subir un archivo o tomarla con la cámara del celular, y quitarla. */
export function ProductPhotoField({ draft, onChange }: { draft: PhotoDraft; onChange: (d: PhotoDraft) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      onChange({ ...draft, value: await resizeProductPhoto(file), changed: true });
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const accept = ALLOWED_PHOTO_TYPES.join(',');
  return (
    <div className="product-photo">
      <div className="row logo-row">
        {draft.value ? <img src={draft.value} alt="Foto del producto" className="product-photo-img" /> : <span className="muted">Sin foto</span>}
        <label className="button-like">
          {draft.value ? 'Cambiar foto' : 'Subir foto'}
          <input type="file" accept={accept} hidden disabled={busy} onChange={pick} />
        </label>
        <label className="button-like">
          <Ico name="camara" /> Tomar foto
          <input type="file" accept={accept} capture="environment" hidden disabled={busy} onChange={pick} />
        </label>
        {draft.value && (
          <button type="button" onClick={() => onChange({ ...draft, value: null, changed: true })}>
            Quitar foto
          </button>
        )}
      </div>
      <small className="muted">
        JPG, PNG o WebP de hasta 10 MB. Se reduce a 512 px y se guarda aparte.{draft.changed ? ' Se guarda al tocar «Guardar».' : ''}
      </small>
      {busy && <small className="muted"> Procesando…</small>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
