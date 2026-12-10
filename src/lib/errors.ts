import { allFields } from '../data/schema';
import { formatBytes } from './media';
import { MAX_REQUEST_BYTES } from './limits';

export type SubmitErrorKind =
  | 'too-large'
  | 'validation'
  | 'auth'
  | 'rate-limit'
  | 'server'
  | 'unavailable'
  | 'timeout'
  | 'offline'
  | 'network'
  | 'unexpected';

export interface SubmitError {
  kind: SubmitErrorKind;
  status?: number;
  title: string;
  message: string;
  /** Detalle técnico/legible opcional (ej. lista de campos inválidos). */
  details?: string[];
  /** true si volver a enviar tal cual puede funcionar (falla transitoria). */
  retryable: boolean;
  /** Campos del formulario implicados, para llevar a la persona al paso correcto. */
  fieldIds?: string[];
  /** Código corto para que la persona lo cite a soporte. */
  reference: string;
}

export interface SizeEntry {
  fieldId: string;
  label: string;
  bytes: number;
}

function makeReference(status?: number): string {
  const stamp = new Date().toISOString().replace(/\D/g, '').slice(2, 14); // aammddhhmmss
  return `${status ?? 'NET'}-${stamp}`;
}

/** Extrae mensajes legibles del cuerpo de error, sea del proxy (`{error}`)
 * o de Nest (`{message: string | string[]}`). Cualquier otra cosa (HTML,
 * texto plano, vacío) devuelve []. */
export function extractMessages(body: unknown): string[] {
  if (!body || typeof body !== 'object') return [];
  const { message, error } = body as { message?: unknown; error?: unknown };
  const out: string[] = [];
  if (Array.isArray(message)) out.push(...message.filter((m): m is string => typeof m === 'string'));
  else if (typeof message === 'string') out.push(message);
  // `error` en Nest es el nombre HTTP ("Bad Request"); en el proxy es el texto real.
  if (typeof error === 'string' && out.length === 0) out.push(error);
  return out;
}

/** class-validator prefija el mensaje con el nombre de la propiedad
 * ("housing_location must be ..."). Lo usamos para ubicar el campo. */
export function fieldIdsFromMessages(messages: string[]): string[] {
  const ids = new Set<string>();
  for (const msg of messages) {
    const field = allFields.find((f) => msg === f.id || msg.startsWith(`${f.id} `) || msg.startsWith(`${f.id}.`));
    if (field) ids.add(field.id);
  }
  return [...ids];
}

function labelOf(id: string): string {
  return allFields.find((f) => f.id === id)?.label ?? id;
}

export function tooLargeError(totalBytes: number, entries: SizeEntry[], status?: number): SubmitError {
  const sorted = [...entries].sort((a, b) => b.bytes - a.bytes);
  const known = totalBytes > 0 ? ` (${formatBytes(totalBytes)} de un máximo de ${formatBytes(MAX_REQUEST_BYTES)})` : '';
  return {
    kind: 'too-large',
    status,
    title: 'Tus archivos pesan demasiado',
    message: `Entre fotos y documentos el envío es muy pesado${known}. Quita algunas fotos o adjunta un documento más liviano; también puedes usar el enlace externo (Drive, WeTransfer) para el material pesado.`,
    details: sorted.filter((e) => e.bytes > 0).map((e) => `${e.label}: ${formatBytes(e.bytes)}`),
    retryable: false,
    fieldIds: sorted.length > 0 ? [sorted[0].fieldId] : undefined,
    reference: makeReference(status),
  };
}

interface FailureInput {
  status: number;
  /** Cuerpo ya parseado si era JSON; undefined si no lo era (HTML, texto, vacío). */
  body?: unknown;
  /** Cabecera x-vercel-error, si existe. */
  vercelError?: string | null;
  sizeEntries?: SizeEntry[];
  totalBytes?: number;
}

/** Traduce una respuesta HTTP no exitosa en un error accionable. Pura: sin red ni DOM. */
export function describeHttpFailure({ status, body, vercelError, sizeEntries = [], totalBytes = 0 }: FailureInput): SubmitError {
  const messages = extractMessages(body);
  const reference = makeReference(status);

  if (status === 413 || vercelError === 'FUNCTION_PAYLOAD_TOO_LARGE') {
    return tooLargeError(totalBytes, sizeEntries, status);
  }

  if (status === 400 || status === 415 || status === 422) {
    const fieldIds = fieldIdsFromMessages(messages);
    const labels = fieldIds.map(labelOf);
    return {
      kind: 'validation',
      status,
      title: 'Hay datos que debemos corregir',
      message:
        labels.length > 0
          ? `Revisa estas respuestas: ${labels.join('; ')}.`
          : 'El servidor no aceptó alguna de tus respuestas o archivos. Revisa el formulario e intenta de nuevo.',
      details: messages,
      retryable: false,
      fieldIds,
      reference,
    };
  }

  if (status === 401 || status === 403) {
    return {
      kind: 'auth',
      status,
      title: 'Problema de nuestro lado',
      message:
        'No pudimos autorizar el envío. No es un error tuyo: tus respuestas siguen guardadas. Intenta más tarde o escríbenos indicando el código de referencia.',
      retryable: false,
      reference,
    };
  }

  if (status === 429) {
    return {
      kind: 'rate-limit',
      status,
      title: 'Demasiados intentos',
      message: 'Recibimos muchos envíos seguidos. Espera un minuto e intenta de nuevo; tus respuestas siguen guardadas.',
      retryable: true,
      reference,
    };
  }

  if (status === 408 || status === 504) {
    return {
      kind: 'timeout',
      status,
      title: 'El envío tardó demasiado',
      message:
        'La conexión fue muy lenta o el servidor tardó en responder. Intenta de nuevo; si estás con datos móviles, prueba con wifi o con menos fotos.',
      retryable: true,
      reference,
    };
  }

  if (status === 502 || status === 503) {
    return {
      kind: 'unavailable',
      status,
      title: 'Servicio no disponible por ahora',
      message: 'Nuestro servidor no está respondiendo en este momento. Tus respuestas siguen guardadas: intenta de nuevo en unos minutos.',
      details: messages,
      retryable: true,
      reference,
    };
  }

  if (status >= 500) {
    return {
      kind: 'server',
      status,
      title: 'Error en nuestro servidor',
      message:
        'Ocurrió un error al procesar tu postulación. Tus respuestas siguen guardadas: intenta de nuevo y, si persiste, cita el código de referencia al contactarnos.',
      details: messages,
      retryable: true,
      reference,
    };
  }

  return {
    kind: 'unexpected',
    status,
    title: 'No pudimos enviar tu formulario',
    message: `Recibimos una respuesta inesperada del servidor (${status}). Intenta de nuevo.`,
    details: messages,
    retryable: true,
    reference,
  };
}

export function networkFailure(kind: 'offline' | 'timeout' | 'network'): SubmitError {
  const reference = makeReference();
  if (kind === 'offline') {
    return {
      kind,
      title: 'Sin conexión a internet',
      message: 'Parece que no tienes internet. Tus respuestas siguen guardadas: cuando vuelva la conexión, reintenta.',
      retryable: true,
      reference,
    };
  }
  if (kind === 'timeout') {
    return {
      kind,
      title: 'El envío tardó demasiado',
      message: 'La conexión es muy lenta y el envío no terminó. Prueba con wifi o con menos fotos, y reintenta.',
      retryable: true,
      reference,
    };
  }
  return {
    kind,
    title: 'No pudimos conectar',
    message: 'No se pudo comunicar con el servidor. Revisa tu conexión y reintenta; tus respuestas siguen guardadas.',
    retryable: true,
    reference,
  };
}
