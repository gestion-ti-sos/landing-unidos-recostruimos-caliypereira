import type { FormValues } from '../data/types';
import { allFields } from '../data/schema';
import { isFieldVisible } from './validation';
import { MAX_REQUEST_BYTES } from './limits';
import {
  describeHttpFailure,
  networkFailure,
  tooLargeError,
  type SizeEntry,
  type SubmitError,
} from './errors';
import { fieldRequiresOtherDetail, getOtherDetailFieldId } from './other-detail';

export type SubmitResult = { ok: true } | { ok: false; error: SubmitError };

/** Tiempo máximo de espera de la petición completa (el proxy tiene maxDuration de 60 s). */
const CLIENT_TIMEOUT_MS = 65_000;

export interface SubmitMeta {
  /** Tiempo real (en segundos) que tardó la persona en llenar el formulario. */
  durationSeconds?: number;
}

const ENDPOINT = "/api/send-form";

export async function buildFormData(values: FormValues, meta?: SubmitMeta): Promise<FormData> {
  const formData = new FormData();

  for (const field of allFields) {
    if (!isFieldVisible(field, values)) continue;
    const value = values[field.id];

    if (value !== undefined && value !== '') {
      if (field.type === 'file') {
        const files = (Array.isArray(value) ? value : []) as File[];
        if (files.length > 0) {
          // Las imágenes ya se comprimen al seleccionarlas (ver Wizard.tsx).
          for (const file of files) formData.append(field.id, file, file.name);
        }
      } else if (Array.isArray(value)) {
        for (const v of value) formData.append(`${field.id}[]`, String(v));
      } else {
        formData.append(field.id, String(value));
      }
    }

    // Detalle libre de "Otro" (ver lib/otherDetail.ts) — viaja como un
    // campo aparte, ej. `document_type__otro_detalle`.
    if (fieldRequiresOtherDetail(field, values)) {
      const detailId = getOtherDetailFieldId(field);
      const detailValue = values[detailId];
      if (typeof detailValue === 'string' && detailValue.trim() !== '') {
        formData.append(detailId, detailValue.trim());
      }
    }
  }

  formData.append('submitted_at', new Date().toISOString());
  if (meta?.durationSeconds !== undefined) {
    formData.append('form_duration_seconds', String(meta.durationSeconds));
  }
  return formData;
}

/** Peso de los archivos de cada campo visible, para explicar qué reducir. */
export function collectFileSizes(values: FormValues): SizeEntry[] {
  const entries: SizeEntry[] = [];
  for (const field of allFields) {
    if (field.type !== 'file' || !isFieldVisible(field, values)) continue;
    const files = ((values[field.id] as File[] | undefined) ?? []).filter(Boolean);
    const bytes = files.reduce((sum, f) => sum + f.size, 0);
    if (bytes > 0) entries.push({ fieldId: field.id, label: field.label, bytes });
  }
  return entries;
}

async function readJsonBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined; // HTML, texto plano o vacío (ej. 413 de Vercel)
  }
}

export async function submitForm(values: FormValues, meta?: SubmitMeta): Promise<SubmitResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, error: networkFailure('offline') };
  }

  const sizeEntries = collectFileSizes(values);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);

  try {
    const formData = await buildFormData(values, meta);

    // Peso real de la petición (multipart incluido). Si Vercel la va a
    // rechazar con un 413 mudo, lo detectamos aquí y explicamos por qué.
    const totalBytes = (await new Response(formData).blob()).size;
    if (totalBytes > MAX_REQUEST_BYTES) {
      return { ok: false, error: tooLargeError(totalBytes, sizeEntries) };
    }

    const res = await fetch(ENDPOINT, { method: 'POST', body: formData, signal: controller.signal });
    if (!res.ok) {
      const body = await readJsonBody(res);
      return {
        ok: false,
        error: describeHttpFailure({
          status: res.status,
          body,
          vercelError: res.headers.get('x-vercel-error'),
          sizeEntries,
          totalBytes,
        }),
      };
    }
    return { ok: true };
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    return { ok: false, error: networkFailure(aborted ? 'timeout' : offline ? 'offline' : 'network') };
  } finally {
    clearTimeout(timer);
  }
}
