import { useEffect, useRef, useState } from 'react';

interface Props {
  onCode: (code: string) => void;
  /** Ms en que se ignora el mismo código para no contarlo dos veces seguidas. */
  repeatCooldownMs?: number;
}

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'];

type Detector = { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> };

/**
 * Escaneo continuo con la cámara trasera. Usa BarcodeDetector nativo (Chrome Android)
 * y si no existe (iPhone, Firefox) carga ZXing como respaldo.
 */
export function CameraScanner({ onCode, repeatCooldownMs = 1500 }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [error, setError] = useState<string | null>(null);
  const [engine, setEngine] = useState<string>('');

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let stopZxing: (() => void) | null = null;
    let last = { code: '', at: 0 };

    const emit = (code: string) => {
      const now = Date.now();
      if (code === last.code && now - last.at < repeatCooldownMs) return;
      last = { code, at: now };
      onCodeRef.current(code);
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
    <div className="camera">
      <video ref={videoRef} muted playsInline />
      <div className="camera-guide" />
      {error ? <p className="error">{error}</p> : <small className="muted">Cámara ({engine || 'iniciando'}) — apunta a los códigos uno tras otro</small>}
    </div>
  );
}
