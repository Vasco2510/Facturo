import { useEffect, useState } from 'react';
import { boletaCode, type Boleta } from '../domain/boleta';
import { boletaFromHash } from '../domain/boletaLink';
import { BoletaPaper } from '../print/BoletaPaper';
import { shareOrDownloadBoleta } from '../print/boletaImage';
import { printElement } from '../print/printElement';

/**
 * Lo que ve el cliente al escanear el QR «llévate tu boleta» (bloque 249): sin ingresar a la app ni leer datos del
 * negocio. La boleta viene en el enlace (`#boleta=…`) y se muestra como texto; se descarga en JPG o se guarda en PDF
 * con «Imprimir → Guardar como PDF» del celular.
 */
export default function BoletaPublic({ hash }: { hash: string }) {
  const [b, setB] = useState<Boleta | null | 'cargando'>('cargando');
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    void boletaFromHash(hash).then(setB, () => setB(null));
  }, [hash]);

  useEffect(() => {
    if (b && b !== 'cargando') document.title = `Boleta ${boletaCode(b)}`;
  }, [b]);

  if (b === 'cargando') return <main className="boleta-public"><p>Abriendo la boleta…</p></main>;
  if (!b) {
    return (
      <main className="boleta-public">
        <h1>No se pudo abrir la boleta</h1>
        <p>El enlace está incompleto o dañado. Pide que te muestren el QR otra vez.</p>
      </main>
    );
  }
  return (
    <main className="boleta-public">
      <h1 className="boleta-heading">{`Boleta ${boletaCode(b)}`}</h1>
      <BoletaPaper b={b} />
      {notice && <p role="status">{notice}</p>}
      <div className="boleta-actions">
        <button
          type="button"
          className="primary"
          onClick={() => void shareOrDownloadBoleta(b).then((r) => setNotice(r === 'compartida' ? 'Imagen lista.' : 'Imagen descargada.'), () => setNotice('No se pudo crear la imagen.'))}
        >
          Guardar imagen (JPG)
        </button>
        <button type="button" onClick={() => printElement(<BoletaPaper b={b} />)}>Guardar PDF</button>
      </div>
    </main>
  );
}
