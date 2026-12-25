/**
 * Claves de los buscadores web (bloque 237), leídas del entorno del servidor: secretos del Worker de Cloudflare o
 * `.env.local` en la PC (servidor de Vite). Vive fuera de src/ a propósito: el código de la app (que baja al navegador)
 * no nombra ni lee estas variables (lo revisa src/data/backend.test.ts).
 */
import { usableKey, type WebKeys, type WebProviderId } from '../src/domain/webSearch';

export const WEB_KEY_ENV: Record<WebProviderId, string> = {
  tavily: 'TAVILY_API_KEY',
  serper: 'SERPER_API_KEY',
  brave: 'BRAVE_SEARCH_API_KEY',
  serpapi: 'SERPAPI_API_KEY',
};

/** Las claves que hay (vacías o de relleno no cuentan). */
export function webKeysFromEnv(env: Record<string, unknown>): WebKeys {
  const keys: WebKeys = {};
  for (const [id, name] of Object.entries(WEB_KEY_ENV) as [WebProviderId, string][]) {
    const k = usableKey(typeof env[name] === 'string' ? (env[name] as string) : undefined);
    if (k) keys[id] = k;
  }
  return keys;
}
