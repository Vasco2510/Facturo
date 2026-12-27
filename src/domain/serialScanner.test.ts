import { describe, expect, it } from 'vitest';
import { MAX_SERIAL_CODE, createLineSplitter, normalizeSerialMemory, serialErrorText, serialPortLabel, serialSupportText } from './serialScanner';

describe('lector por puerto serie (bloque 270)', () => {
  it('corta cada lectura por CR, LF, CR+LF o ETX, aunque llegue en pedazos', () => {
    const s = createLineSplitter();
    expect(s.push('20000000')).toEqual([]);
    expect(s.pending()).toBe('20000000');
    expect(s.push('00015\r')).toEqual(['2000000000015']);
    expect(s.push('\n7750\n')).toEqual(['7750']);
    expect(s.push('A1\r\nB2\u0003C3\r')).toEqual(['A1', 'B2', 'C3']);
    expect(s.pending()).toBe('');
  });

  it('quita prefijos de control (STX) y espacios; las líneas vacías no son códigos', () => {
    const s = createLineSplitter();
    expect(s.push('\u0002 2000000000015 \r\n\r\n\n')).toEqual(['2000000000015']);
  });

  it('el ruido sin fin de línea no crece sin límite', () => {
    const s = createLineSplitter();
    s.push('x'.repeat(MAX_SERIAL_CODE + 1));
    expect(s.pending()).toBe('');
    expect(s.push('123456\n')).toEqual(['123456']);
  });

  it('la memoria del equipo se limpia: velocidad conocida o 9600', () => {
    expect(normalizeSerialMemory(null)).toEqual({ auto: false, baudRate: 9600 });
    expect(normalizeSerialMemory({ auto: true, baudRate: 115200 })).toEqual({ auto: true, baudRate: 115200 });
    expect(normalizeSerialMemory({ auto: 'si', baudRate: 1234 })).toEqual({ auto: false, baudRate: 9600 });
  });

  it('textos para la persona: navegador, puerto y errores', () => {
    expect(serialSupportText(true, true)).toBeNull();
    expect(serialSupportText(false, true)).toMatch(/Chrome o Edge/);
    expect(serialSupportText(true, false)).toMatch(/https/);
    expect(serialPortLabel({ usbVendorId: 0x0c2e, usbProductId: 0x0b61 })).toBe('Lector USB serie 0C2E:0B61');
    expect(serialPortLabel(undefined)).toBe('Lector por puerto serie');
    expect(serialErrorText({ name: 'NotFoundError' })).toBe('No se eligió ningún puerto.');
    expect(serialErrorText({ name: 'InvalidStateError' })).toMatch(/ya estaba abierto/);
    expect(serialErrorText(new Error('x'))).toBe('No se pudo conectar el lector por puerto serie.');
  });
});
