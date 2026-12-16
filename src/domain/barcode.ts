/** Dígito verificador EAN-13 / EAN-8 / UPC-A (GS1). */
export function gs1CheckDigit(body: string): number {
  let sum = 0;
  const digits = body.split('').reverse();
  digits.forEach((d, i) => {
    sum += Number(d) * (i % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10;
}

export function isValidGS1(code: string): boolean {
  if (!/^\d{8}$|^\d{12,14}$/.test(code)) return false;
  return gs1CheckDigit(code.slice(0, -1)) === Number(code.slice(-1));
}

/** Normaliza lo que entrega el lector: quita espacios y saltos de línea. */
export function normalizeBarcode(raw: string): string {
  return raw.replace(/\s+/g, '');
}

/** Crea un EAN-13 de uso interno (prefijo 20-29 reservado por GS1 para uso en tienda). */
export function internalEAN13(seq: number): string {
  const body = '200' + String(seq).padStart(9, '0');
  return body + gs1CheckDigit(body);
}
