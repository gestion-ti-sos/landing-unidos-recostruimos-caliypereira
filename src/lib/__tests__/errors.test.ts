import { describe, expect, it } from 'vitest';
import { describeHttpFailure, extractMessages, fieldIdsFromMessages, tooLargeError } from '../errors';

describe('describeHttpFailure', () => {
  it('413 sin cuerpo JSON se explica como archivos pesados y no es reintentable', () => {
    const e = describeHttpFailure({
      status: 413,
      sizeEntries: [
        { fieldId: 'photos', label: 'Fotos', bytes: 3_000_000 },
        { fieldId: 'authority_concept_document', label: 'Documento', bytes: 2_000_000 },
      ],
      totalBytes: 5_000_000,
    });
    expect(e.kind).toBe('too-large');
    expect(e.retryable).toBe(false);
    expect(e.fieldIds).toEqual(['photos']);
    expect(e.details?.[0]).toContain('Fotos');
  });

  it('x-vercel-error de payload se trata como 413', () => {
    expect(describeHttpFailure({ status: 500, vercelError: 'FUNCTION_PAYLOAD_TOO_LARGE' }).kind).toBe('too-large');
  });

  it('400 de Nest con arreglo de mensajes ubica el campo', () => {
    const e = describeHttpFailure({
      status: 400,
      body: { message: ['housing_location must be one of the following values'], error: 'Bad Request', statusCode: 400 },
    });
    expect(e.kind).toBe('validation');
    expect(e.fieldIds).toEqual(['housing_location']);
    expect(e.retryable).toBe(false);
  });

  it.each([
    [401, 'auth', false],
    [429, 'rate-limit', true],
    [408, 'timeout', true],
    [504, 'timeout', true],
    [502, 'unavailable', true],
    [503, 'unavailable', true],
    [500, 'server', true],
    [418, 'unexpected', true],
  ])('status %i -> %s (retryable=%s)', (status, kind, retryable) => {
    const e = describeHttpFailure({ status });
    expect(e.kind).toBe(kind);
    expect(e.retryable).toBe(retryable);
    expect(e.reference).toContain(String(status));
  });
});

describe('extractMessages', () => {
  it('soporta string, arreglo, error del proxy y basura', () => {
    expect(extractMessages({ message: 'x' })).toEqual(['x']);
    expect(extractMessages({ message: ['a', 'b'] })).toEqual(['a', 'b']);
    expect(extractMessages({ error: 'No se pudo' })).toEqual(['No se pudo']);
    expect(extractMessages(undefined)).toEqual([]);
    expect(extractMessages('<html>')).toEqual([]);
  });
});

describe('fieldIdsFromMessages', () => {
  it('ignora mensajes que no empiezan con un id conocido', () => {
    expect(fieldIdsFromMessages(['algo raro'])).toEqual([]);
  });
});

describe('tooLargeError', () => {
  it('sin desglose igual devuelve mensaje', () => {
    expect(tooLargeError(0, []).fieldIds).toBeUndefined();
  });
});
