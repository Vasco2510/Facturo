import { describe, expect, it } from 'vitest';
import { appendTranscript, bytesToBase64, pickRecordMime, voiceMode } from './voiceInput';

describe('cómo dicta este equipo', () => {
  it('graba solo con IA en la nube y un navegador que puede grabar; si la grabación falló, el dictado del navegador', () => {
    expect(voiceMode({ usesAi: true, canRecord: true, hasSpeech: true })).toBe('grabar');
    expect(voiceMode({ usesAi: true, canRecord: true, hasSpeech: false })).toBe('grabar');
    expect(voiceMode({ usesAi: false, canRecord: true, hasSpeech: true })).toBe('navegador');
    expect(voiceMode({ usesAi: true, canRecord: false, hasSpeech: true })).toBe('navegador');
    expect(voiceMode({ usesAi: true, canRecord: true, hasSpeech: true, recordFailed: true })).toBe('navegador');
    expect(voiceMode({ usesAi: true, canRecord: true, hasSpeech: false, recordFailed: true })).toBe('ninguno');
  });

  it('elige el primer formato que el navegador graba', () => {
    expect(pickRecordMime((m) => m.startsWith('audio/webm'))).toBe('audio/webm;codecs=opus');
    expect(pickRecordMime((m) => m === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecordMime(() => false)).toBeNull();
    expect(pickRecordMime(() => { throw new Error('raro'); })).toBeNull();
  });

  it('base64 por partes igual que de una vez, y une lo transcrito', () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 251);
    expect(bytesToBase64(big)).toBe(btoa(String.fromCharCode(...big.subarray(0, 50_000)) + String.fromCharCode(...big.subarray(50_000))));
    expect(bytesToBase64(new Uint8Array([104, 111, 108, 97]))).toBe('aG9sYQ==');
    expect(appendTranscript('', ' agua cielo ')).toBe('agua cielo');
    expect(appendTranscript('gaseosa', 'a tres cincuenta')).toBe('gaseosa a tres cincuenta');
    expect(appendTranscript('gaseosa', '  ')).toBe('gaseosa');
  });
});
