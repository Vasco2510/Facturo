/**
 * Proveedor «Anthropic» del asistente (bloque 184): arma el pedido para la función `ai-proxy` de Supabase y traduce
 * su respuesta. No sabe de red ni de supabase-js: recibe una función `invoke` (en la app, `supabase.functions.invoke`
 * envuelta en `data/aiClient.ts`; en las pruebas, una falsa). Solo manda el dictado, el código y los nombres de
 * categorías y proveedores.
 */
import { AdviceError, type AdviceProvider } from './aiBudget';
import { AiError, AI_DEFAULT_MODEL, type AiFailure, type AiProvider, type AiProviderAnswer } from './aiAssistant';

/** Resultado normalizado de llamar a la función. */
export type AiInvokeResult =
  | { ok: true; data: unknown }
  | { ok: false; status?: number; code?: string; message: string; offline?: boolean };

export type AiInvoke = (body: Record<string, unknown>) => Promise<AiInvokeResult>;

/** Modelo válido para el pedido (la función vuelve a revisarlo y solo deja los permitidos). */
export function modelProblem(model: string): string | null {
  return /^[a-z0-9][a-z0-9.-]{0,59}$/.test(model) ? null : 'El modelo solo puede llevar letras minúsculas, números, puntos y guiones';
}

function failureKind(r: Extract<AiInvokeResult, { ok: false }>): AiFailure {
  if (r.offline) return 'sin_internet';
  switch (r.code) {
    case 'tope': return 'tope';
    case 'sin_clave': return 'sin_clave';
    case 'sin_sesion': return 'sesion';
    case 'sin_migracion': return 'sin_migracion';
    case 'respuesta': return 'invalida';
  }
  if (r.status === 429 && r.code == null) return 'tope';
  if (r.status === 401) return 'sesion';
  return 'error';
}

export function anthropicProvider(invoke: AiInvoke, model: string = AI_DEFAULT_MODEL): AiProvider {
  return {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    async completeProduct(req): Promise<AiProviderAnswer> {
      // Solo estos campos salen del equipo: nada de clientes, ventas ni precios del negocio.
      const body = { text: req.text, ...(req.code ? { code: req.code } : {}), categories: req.categories, suppliers: req.suppliers, today: req.today, model };
      const r = await invoke(body);
      if (!r.ok) throw new AiError(failureKind(r), r.message);
      const d = r.data as { ficha?: unknown; used?: unknown; limit?: unknown } | null;
      if (!d || typeof d !== 'object' || !('ficha' in d)) throw new AiError('invalida', 'La función no devolvió una ficha');
      return {
        ficha: d.ficha,
        ...(typeof d.used === 'number' ? { used: d.used } : {}),
        ...(typeof d.limit === 'number' ? { limit: d.limit } : {}),
      };
    },
  };
}

/**
 * Consejos con la cadena de la nube (bloque 168, tarea «consejo» de `ai-proxy`): solo viajan los hechos ya armados; la
 * instrucción vive en el servidor. El servidor cuenta la consulta en su tope mensual; aquí no suma gasto.
 */
export function cloudAdviceProvider(invoke: AiInvoke, task: 'consejo' | 'catalogo' = 'consejo'): AdviceProvider {
  return {
    label: 'IA en la nube',
    pricePerMTok: { input: 0, output: 0 },
    async advise(_system, prompt) {
      const r = await invoke({ task, resumen: prompt });
      if (!r.ok) {
        const kind = failureKind(r);
        throw new AdviceError(kind === 'sin_migracion' ? 'error' : kind, r.message);
      }
      const d = r.data as { consejo?: unknown } | null;
      if (!d || typeof d !== 'object' || !('consejo' in d)) throw new AdviceError('invalida', 'La función no devolvió consejos');
      return { json: d.consejo };
    },
  };
}
