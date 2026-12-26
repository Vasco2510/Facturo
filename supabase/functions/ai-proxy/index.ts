// Función de Supabase (Deno) de los bloques 184 y 225: puente entre la app y los proveedores de IA (Groq, Gemini y
// OpenRouter gratis primero; Anthropic al final). Toda la lógica está en
// logic.ts (probada con vitest); aquí solo se conecta con el entorno. Las claves salen de los secretos de Supabase
// (`supabase secrets set GROQ_API_KEY=…`; también FIREWORKS_API_KEY, GEMINI_API_KEY, OPENROUTER_API_KEY y ANTHROPIC_API_KEY, cada una
// opcional: solo se usa el proveedor cuya clave existe) y nunca se escriben en un log ni vuelven al navegador.
// OPENROUTER_MODEL elige el modelo «:free» de OpenRouter.
// Variables opcionales: AI_MODEL (por defecto claude-haiku-4-5), AI_ALLOWED_MODELS (lista separada por comas) y
// AI_MONTHLY_LIMIT (consultas por mes y por negocio, por defecto 300). SUPABASE_URL y SUPABASE_ANON_KEY las pone Supabase.
import { handleAiProxy } from './logic.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const limit = Number(Deno.env.get('AI_MONTHLY_LIMIT'));
  const allowed = (Deno.env.get('AI_ALLOWED_MODELS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const out = await handleAiProxy(
    { method: req.method, authorization: req.headers.get('authorization'), bodyText: await req.text() },
    {
      keys: {
        fireworks: Deno.env.get('FIREWORKS_API_KEY'),
        groq: Deno.env.get('GROQ_API_KEY'),
        gemini: Deno.env.get('GEMINI_API_KEY'),
        openrouter: Deno.env.get('OPENROUTER_API_KEY'),
        anthropic: Deno.env.get('ANTHROPIC_API_KEY'),
      },
      openrouterModel: Deno.env.get('OPENROUTER_MODEL') || undefined,
      supabaseUrl: Deno.env.get('SUPABASE_URL'),
      anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
      defaultModel: Deno.env.get('AI_MODEL') || undefined,
      allowedModels: allowed,
      ...(Number.isFinite(limit) && limit > 0 ? { monthlyLimit: limit } : {}),
      fetch,
    },
  );
  return new Response(JSON.stringify(out.body), { status: out.status, headers: { ...CORS, 'content-type': 'application/json' } });
});
