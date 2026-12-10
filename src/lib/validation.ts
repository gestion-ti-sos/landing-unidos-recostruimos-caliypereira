import type { Field, FormValues } from '../data/types';
import { allFields } from '../data/schema';
import { fieldRequiresOtherDetail, getOtherDetailFieldId } from './other-detail';
import { MAX_REQUEST_BYTES } from './limits';
import { formatBytes } from './media';

/** Reserva para los campos de texto y el overhead multipart. */
const FORM_TEXT_MARGIN_BYTES = 300 * 1024;

/** Suma el peso de los archivos de todos los campos de archivo visibles. */
export function totalFileBytes(values: FormValues): number {
  let total = 0;
  for (const f of allFields) {
    if (f.type !== 'file' || !isFieldVisible(f, values)) continue;
    const files = values[f.id];
    if (Array.isArray(files)) for (const file of files as File[]) total += file?.size ?? 0;
  }
  return total;
}

export function isFieldVisible(field: Field, values: FormValues): boolean {
  return field.visibleIf ? field.visibleIf(values) : true;
}

export function isFieldRequired(field: Field, values: FormValues): boolean {
  if (field.requiredIf) return field.requiredIf(values);
  return Boolean(field.required);
}

/** Devuelve un mensaje de error o null si el campo es válido. */
export function validateField(field: Field, values: FormValues): string | null {
  if (!isFieldVisible(field, values)) return null;

  const value = values[field.id];
  const required = isFieldRequired(field, values);

  const isEmpty =
    value === undefined ||
    value === '' ||
    (Array.isArray(value) && value.length === 0) ||
    (field.type === 'consent' && value !== true);

  if (field.type === 'consent') {
    if (required && value !== true) return 'Necesitamos que marques esta casilla para continuar.';
    return null;
  }

  if (required && isEmpty) {
    return 'Este campo es obligatorio.';
  }

  if (isEmpty) return null; // opcional y vacío: nada más que validar

  switch (field.type) {
    case 'tel': {
      const digits = String(value).replace(/\D/g, '');
      if (field.exactDigits && digits.length !== field.exactDigits) {
        return `Debe tener exactamente ${field.exactDigits} dígitos.`;
      }
      return null;
    }
    case 'email': {
      const ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
      return ok ? null : 'Ingresa un correo válido.';
    }
    case 'url': {
      try {
        new URL(String(value));
        return null;
      } catch {
        return 'Ingresa un enlace válido (debe empezar con https://).';
      }
    }
    case 'checkbox-group': {
      const arr = value as string[];
      if (field.minSelected && arr.length < field.minSelected) {
        return `Selecciona al menos ${field.minSelected} opción(es).`;
      }
      if (field.maxSelected && arr.length > field.maxSelected) {
        return `Selecciona como máximo ${field.maxSelected} opción(es).`;
      }
      return null;
    }
    case 'number': {
      const n = Number(value);
      if (Number.isNaN(n)) return 'Ingresa un número válido.';
      if (field.min !== undefined && n < field.min) return `El mínimo es ${field.min}.`;
      if (field.max !== undefined && n > field.max) return `El máximo es ${field.max}.`;
      return null;
    }
    case 'file': {
      const files = value as File[];
      if (!Array.isArray(files)) return null;
      if (field.maxFiles && files.length > field.maxFiles) {
        return `Puedes adjuntar como máximo ${field.maxFiles} archivo(s).`;
      }
      if (field.maxSizeMB) {
        const tooBig = files.find((f) => f.size > field.maxSizeMB! * 1024 * 1024);
        if (tooBig) {
          return `"${tooBig.name}" pesa ${formatBytes(tooBig.size)} y el máximo es ${field.maxSizeMB} MB. Elige un archivo más liviano.`;
        }
      }
      // Tope de TODO el envío (no solo de este campo): Vercel rechaza con 413 mudo.
      const total = totalFileBytes(values);
      if (total > MAX_REQUEST_BYTES - FORM_TEXT_MARGIN_BYTES) {
        return `Entre todos los archivos pesan ${formatBytes(total)} y el máximo conjunto es ${formatBytes(MAX_REQUEST_BYTES - FORM_TEXT_MARGIN_BYTES)}. Quita algunas fotos o usa el enlace externo.`;
      }
      return null;
    }
    default:
      return null;
  }
}

/** Valida todos los campos visibles de una sección. Devuelve un mapa id -> error.
 * Incluye también el campo de detalle libre de "Otro" cuando corresponda
 * (ver lib/otherDetail.ts), bajo la key `${field.id}__otro_detalle`. */
export function validateSection(fields: Field[], values: FormValues): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const err = validateField(field, values);
    if (err) errors[field.id] = err;

    if (fieldRequiresOtherDetail(field, values)) {
      const detailId = getOtherDetailFieldId(field);
      const detailValue = values[detailId];
      const isEmpty = detailValue === undefined || (typeof detailValue === 'string' && detailValue.trim() === '');
      if (isEmpty) {
        errors[detailId] = 'Cuéntanos brevemente cuál.';
      }
    }
  }
  return errors;
}