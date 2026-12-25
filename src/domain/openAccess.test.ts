import { describe, expect, it } from 'vitest';
import { OPEN_ACCESS_PERMISSIONS } from './openAccess';
import { ALL_PERMISSION_IDS } from './permissions';

const fs = (await import('node:fs' as string)) as { readFileSync(p: string, e: string): string };

describe('acceso abierto (bloque 245)', () => {
  it('los permisos son los mismos que da la base (0038) y existen en el catálogo', () => {
    const sql = fs.readFileSync('supabase/migrations/0038_acceso_abierto_y_pin6.sql', 'utf8');
    const m = /select '(\[[^']+\])'::jsonb/.exec(sql);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1])).toEqual([...OPEN_ACCESS_PERMISSIONS]);
    for (const p of OPEN_ACCESS_PERMISSIONS) expect(ALL_PERMISSION_IDS).toContain(p);
  });
  it('nunca da permisos delicados', () => {
    for (const p of ['anular_devolver', 'descuentos', 'ajustar_stock', 'registrar_compras', 'ver_finanzas', 'registrar_finanzas', 'configuracion', 'respaldo', 'gestionar_equipo']) {
      expect(OPEN_ACCESS_PERMISSIONS).not.toContain(p);
    }
  });
});
