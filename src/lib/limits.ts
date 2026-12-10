/**
 * Tope de la petición completa (texto + archivos).
 *
 * Vercel corta las funciones serverless en ~4,5 MB y responde 413 SIN JSON
 * antes de que corra `api/send-form.ts`. Dejamos margen. Si cambias este
 * valor, cámbialo también en `api/send-form.ts` (MAX_BODY_BYTES): la función
 * no puede importar desde `src/`.
 */
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
