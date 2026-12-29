import { describe, expect, it } from 'vitest';
import { LICENSE_EXCEPTIONS, licenseProblems, licenseSummary, licenseVerdict, lockLicenses } from './depsPolicy';

// Sin @types/node en el proyecto: se carga fs de forma dinámica (solo corre en las pruebas, en Node).
const nodeFs = 'node:fs';
const LOCK = new URL('../../package-lock.json', import.meta.url);

describe('licenseVerdict', () => {
  it('clasifica licencias simples', () => {
    expect(licenseVerdict('MIT')).toBe('permitida');
    expect(licenseVerdict('Apache-2.0')).toBe('permitida');
    expect(licenseVerdict('MPL-2.0')).toBe('condicion');
    expect(licenseVerdict('GPL-3.0-only')).toBe('prohibida');
    expect(licenseVerdict('AGPL-3.0')).toBe('prohibida');
    expect(licenseVerdict('LGPL-2.1')).toBe('prohibida');
    expect(licenseVerdict('BUSL-1.1')).toBe('prohibida');
  });

  it('sin licencia o con licencia propia del autor no pasa', () => {
    expect(licenseVerdict(undefined)).toBe('sin-licencia');
    expect(licenseVerdict('')).toBe('sin-licencia');
    expect(licenseVerdict('UNLICENSED')).toBe('sin-licencia');
    expect(licenseVerdict('SEE LICENSE IN LICENSE.md')).toBe('sin-licencia');
  });

  it('OR elige la mejor opción y AND exige todas', () => {
    expect(licenseVerdict('(Unlicense OR Apache-2.0)')).toBe('permitida');
    expect(licenseVerdict('(GPL-2.0 OR MIT)')).toBe('permitida');
    expect(licenseVerdict('(MIT AND GPL-3.0)')).toBe('prohibida');
    expect(licenseVerdict('MIT AND MPL-2.0')).toBe('condicion');
    expect(licenseVerdict('(MIT OR (GPL-3.0 AND BSD-3-Clause))')).toBe('permitida');
    expect(licenseVerdict('Apache-2.0 WITH LLVM-exception')).toBe('permitida');
    expect(licenseVerdict('GPL-2.0+')).toBe('prohibida');
  });
});

describe('lockLicenses', () => {
  const lock = {
    packages: {
      '': { license: 'UNLICENSED' },
      'node_modules/a': { version: '1.0.0', license: 'MIT' },
      'node_modules/a/node_modules/b': { version: '2.0.0', license: 'GPL-3.0', dev: true },
      'node_modules/c': { version: '1.0.0', license: 'MPL-2.0' },
      'node_modules/d': { version: '1.0.0' },
      'node_modules/e': { version: '1.0.0', license: { type: 'ISC' } },
      'node_modules/f': { link: true },
    },
  };

  it('ignora la raíz y los enlaces, y saca el nombre del paquete anidado', () => {
    const list = lockLicenses(lock);
    expect(list.map((p) => p.name)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(list.find((p) => p.name === 'b')).toMatchObject({ verdict: 'prohibida', dev: true });
    expect(list.find((p) => p.name === 'c')?.note).toMatch(/sin modificar/);
    expect(list.find((p) => p.name === 'e')?.verdict).toBe('permitida');
  });

  it('licenseProblems devuelve solo prohibidas y sin licencia', () => {
    expect(licenseProblems(lock).map((p) => p.name)).toEqual(['b', 'd']);
    expect(licenseSummary(lockLicenses(lock))).toBe('5 paquetes: 2 permitidas, 1 con condición, 1 prohibidas, 1 sin licencia');
  });
});

describe('package-lock.json real', () => {
  it('ningún paquete instalado tiene una licencia prohibida o falta de licencia (docs/PAQUETES.md)', async () => {
    const fs: { readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'));
    const list = lockLicenses(lock);
    expect(list.length).toBeGreaterThan(0);
    const problems = licenseProblems(lock).map((p) => `${p.name}@${p.version}: ${p.license || '(sin licencia)'}`);
    expect(problems, `Licencias no permitidas. Ver docs/PAQUETES.md.\n${problems.join('\n')}`).toEqual([]);
    console.info(`Licencias: ${licenseSummary(list)}`);
  });

  it('las excepciones de licencia son solo de desarrollo: nunca llegan a la app', async () => {
    const fs: { readFileSync(f: URL, e: string): string } = await import(/* @vite-ignore */ nodeFs);
    const list = lockLicenses(JSON.parse(fs.readFileSync(LOCK, 'utf8')));
    const shipped = list.filter((p) => p.name in LICENSE_EXCEPTIONS && !p.dev).map((p) => p.name);
    expect(shipped).toEqual([]);
  });
});
