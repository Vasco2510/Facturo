/**
 * Lee el código QR de una foto o captura (bloque 266: el QR de Yape de la tienda). Usa zxing, que la app ya trae para
 * la cámara, cargado con `import()` solo cuando se usa. Devuelve el texto del QR o null si no se encontró ninguno.
 */
export async function decodeQrFromFile(file: Blob): Promise<string | null> {
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  const url = URL.createObjectURL(file);
  try {
    const result = await new BrowserQRCodeReader().decodeFromImageUrl(url);
    const text = result.getText();
    return text ? text : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
