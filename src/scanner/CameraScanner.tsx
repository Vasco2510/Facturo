import { useEffect, useRef, useState } from 'react';
import { EMPTY_GATE, REPEAT_WINDOW_MS, scanGate } from '../domain/stackScan';
import { stripHeightPx } from '../domain/scanScreen';
import { NO_FLASH, SCAN_FLASH_MS, flashOn } from '../domain/scanFlash';

interface Props {
  onCode: (code: string) => void;
  /** El mismo código llegó otra vez antes de la ventana (una vez por racha): para preguntar si se suma. */
  onRepeat?: (code: string) => void;
  /** Ms en que se ignora el mismo código para no contarlo dos veces seguidas. */
  repeatCooldownMs?: number;
  /** Pantalla completa (Caja con productos apilados): el video ocupa todo el alto. */
  fullScreen?: boolean;
  /** Franja rectangular (pantalla Escanear, bloque 223): a lo más el 20 % del alto visible. */
  strip?: boolean;
}

/** Alto de la franja según la ventana, al día si se gira el celular. */
function useStripHeight(on: boolean): number | undefined {
  const [h, setH] = useState(() => (on && typeof window !== 'undefined' ? stripHeightPx(window.innerHeight) : undefined));
  useEffect(() => {
    if (!on) return;
    const update = () => setH(stripHeightPx(window.innerHeight));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [on]);
  return h;
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };

/**
 * Escaneo continuo con la cámara trasera. Usa BarcodeDetector nativo (Chrome Android)
 * y si no existe (iPhone, Firefox) carga ZXing como respaldo.
 */
export function CameraScanner({ onCode, onRepeat, repeatCooldownMs = REPEAT_WINDOW_MS, fullScreen = false, strip = false }: Props) {
  const stripHeight = useStripHeight(strip);
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const onRepeatRef = useRef(onRepeat);
  onRepeatRef.current = onRepeat;
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<string>('');
  // Destello verde al aceptar una lectura (bloque 231): `n` como key reinicia la animación en cada código.
  const [flash, setFlash] = useState(NO_FLASH);
  useEffect(() => {
    if (!flash.n) return;
    const t = setTimeout(() => setFlash((f) => (f.n === flash.n ? { ...f, until: 0 } : f)), SCAN_FLASH_MS);
    return () => clearTimeout(t);
  }, [flash.n]);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let stopZxing: (() => void) | null = null;
    let gate = EMPTY_GATE;

    // Regla de doble lectura (bloque 120, función pura en domain/stackScan.ts).
    const emit = (code: string) => {
      const r = scanGate(gate, code, Date.now(), repeatCooldownMs);
      gate = r.state;
      if (r.verdict === 'accept') {
        setFlash((f) => flashOn(f, Date.now()));
        onCodeRef.current(code.trim());
      }
      else if (r.verdict === 'repeat') onRepeatRef.current?.(code.trim());
    };

    async function start() {
      const video = videoRef.current!;
      const BD = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
      try {
        if (BD) {
          const supported = await BD.getSupportedFormats();
          const formats = FORMATS.filter((f) => supported.includes(f));
          if (formats.length) {
            stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
            if (stopped) return;
            video.srcObject = stream;
            await video.play();
            setEngine('nativo');
            const detector = new BD({ formats });
            const loop = async () => {
              if (stopped) return;
              if (video.readyState >= 2) {
                try {
                  for (const r of await detector.detect(video)) emit(r.rawValue);
                } catch {
                  /* frame sin código */
                }
              }
              setTimeout(loop, 120);
            };
            loop();
            return;
          }
        }
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (stopped) return;
        const reader = new BrowserMultiFormatReader();
        setEngine('zxing');
        const controls = await reader.decodeFromConstraints({ video: { facingMode: 'environment' } }, video, (result) => {
          if (result) emit(result.getText());
        });
        stopZxing = () => controls.stop();
        if (stopped) stopZxing();
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setError(
          location.protocol !== 'https:' && location.hostname !== 'localhost'
            ? 'La cámara necesita HTTPS. En el celular usa `npm run dev:phone`.'
            : `No se pudo abrir la cámara: ${msg}`,
        );
      }
    }
    start();
    return () => {
      stopped = true;
      stopZxing?.();
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [repeatCooldownMs]);

  return (
    <div className={strip ? 'camera camera-strip' : fullScreen ? 'camera camera-full' : 'camera'}>
      <div className="camera-view" style={strip ? { height: stripHeight } : undefined}>
        <video ref={videoRef} muted playsInline />
        <div className="camera-guide" aria-hidden="true" />
        {flash.until > 0 && <div key={flash.n} className="camera-guide camera-flash" aria-hidden="true" />}
      </div>
      {error ? <p className="error">{error}</p> : <small className="muted">Cámara ({engine || 'iniciando'}) — apunta a los códigos uno tras otro</small>}
    </div>
  );
}
