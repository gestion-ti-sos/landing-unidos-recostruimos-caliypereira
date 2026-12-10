import { useMemo, useRef, useState } from 'preact/hooks';
import { sections, allFields } from '../../data/schema';
import type { FieldValue } from '../../data/types';
import { isFieldVisible, isFieldRequired, validateSection } from '../../lib/validation';
import { evaluateEligibility } from '../../lib/eligibility';
import { submitForm } from '../../lib/submit';
import { compressImages } from '../../lib/media';
import type { SubmitError } from '../../lib/errors';
import { useFormDraft } from './useFormDraft';
import FieldRenderer from './FieldRenderer';
import ProgressBar from './ProgressBar';
import EligibilityNotice from './EligibilityNotice';

const REQUISITOS_INDEX = sections.findIndex((s) => s.id === 'requisitos');

type Phase = 'form' | 'eligibility-notice' | 'submitting' | 'success' | 'error';

export default function Wizard() {
  const {
    values,
    updateValue,
    savedLabel,
    resumeAvailable,
    filesNotSaved,
    dismissResumeBanner,
    initialStep,
    discardDraft,
    getElapsedSeconds,
  } = useFormDraft();

  const [step, setStep] = useState(initialStep);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [phase, setPhase] = useState<Phase>('form');
  const [submitError, setSubmitError] = useState<SubmitError | null>(null);
  const submitting = useRef(false);
  const topRef = useRef<HTMLDivElement>(null);

  const section = sections[step];
  const visibleFields = useMemo(() => section.fields.filter((f) => isFieldVisible(f, values)), [section, values]);

  function scrollTop() {
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleBack() {
    if (step === 0) return;
    setErrors({});
    setStep((s) => s - 1);
    scrollTop();
  }

  function goToStep(index: number) {
    setErrors({});
    setStep(index);
    scrollTop();
  }

  async function handleContinue() {
    const stepErrors = validateSection(visibleFields, values);
    if (Object.keys(stepErrors).length > 0) {
      setErrors(stepErrors);
      scrollTop();
      return;
    }
    setErrors({});

    if (step === REQUISITOS_INDEX) {
      const { eligible } = evaluateEligibility(values);
      if (!eligible) {
        setPhase('eligibility-notice');
        scrollTop();
        return;
      }
    }

    if (step === sections.length - 1) {
      await handleSubmit();
      return;
    }

    setStep((s) => s + 1);
    scrollTop();
  }

  async function handleSubmit() {
    if (submitting.current) return; // evita doble envío por doble clic
    submitting.current = true;
    setSubmitError(null);
    setPhase('submitting');
    try {
      const result = await submitForm(values, { durationSeconds: getElapsedSeconds() });
      if (result.ok) {
        discardDraft();
        setPhase('success');
      } else {
        setSubmitError(result.error);
        setPhase('error');
      }
    } finally {
      submitting.current = false;
    }
    scrollTop();
  }

  /** Lleva a la persona al paso del campo implicado en el error. */
  function handleFixError() {
    const ids = submitError?.fieldIds ?? [];
    const target = sections.findIndex((sec) => sec.fields.some((f) => ids.includes(f.id)));
    setSubmitError(null);
    setPhase('form');
    if (target >= 0) {
      const fieldErrors: Record<string, string> = {};
      for (const id of ids) fieldErrors[id] = submitError?.kind === 'too-large'
        ? 'Estos archivos son los que más pesan: quita o reemplaza alguno.'
        : 'Revisa este dato.';
      setStep(target);
      setErrors(fieldErrors);
    }
    scrollTop();
  }

  /** Los archivos se comprimen al elegirlos, así validamos el peso ya comprimido. */
  async function handleFieldChange(id: string, val: FieldValue) {
    const field = allFields.find((f) => f.id === id);
    if (field?.type === 'file' && field.compressImages && Array.isArray(val) && val.length > 0) {
      const compressed = await compressImages(val as File[]);
      updateValue(id, compressed, step);
    } else {
      updateValue(id, val, step);
    }
    if (errors[id]) setErrors((prev) => ({ ...prev, [id]: '' }));
  }

  if (phase === 'success') {
    return (
      <div ref={topRef} class="mx-auto flex max-w-lg flex-col items-center gap-3 px-4 py-16 text-center">
        <div class="flex h-14 w-14 items-center justify-center rounded-full bg-(--color-forest) text-2xl text-white">
          ✓
        </div>
        <h2 class="font-display text-2xl text-(--color-ink)">Recibimos tu postulación</h2>
        <p class="text-[15px] text-(--color-slate)">
          Gracias por contarnos tu caso. Nuestro equipo va a revisar la información y se pondrá en contacto contigo
          para coordinar la visita técnica.
        </p>
      </div>
    );
  }

  if (phase === 'submitting') {
    return (
      <div ref={topRef} class="mx-auto flex max-w-lg flex-col items-center gap-3 px-4 py-16 text-center">
        <div class="h-8 w-8 animate-spin rounded-full border-3 border-(--color-line) border-t-(--color-brick)" />
        <p class="text-[15px] text-(--color-slate)">Enviando tu información…</p>
      </div>
    );
  }

  if (phase === 'error' && submitError) {
    const canFix = !submitError.retryable;
    return (
      <div ref={topRef} role="alert" class="mx-auto flex max-w-lg flex-col gap-4 px-4 py-16 text-center">
        <h2 class="font-display text-xl text-(--color-ink)">{submitError.title}</h2>
        <p class="text-[15px] text-(--color-slate)">{submitError.message}</p>
        {submitError.details && submitError.details.length > 0 && (
          <ul class="mx-auto max-w-full list-disc rounded-lg bg-(--color-paper-raised) py-3 pl-8 pr-4 text-left text-sm text-(--color-ink)">
            {submitError.details.slice(0, 8).map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        )}
        <p class="text-xs text-(--color-slate)">Código de referencia: {submitError.reference}</p>
        <div class="mx-auto flex flex-wrap justify-center gap-3">
          {submitError.retryable ? (
            <button
              type="button"
              onClick={handleSubmit}
              class="min-h-11 rounded-lg bg-(--color-forest) px-6 text-[15px] font-medium text-white"
            >
              Reintentar envío
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFixError}
              class="min-h-11 rounded-lg bg-(--color-forest) px-6 text-[15px] font-medium text-white"
            >
              {submitError.kind === 'too-large' ? 'Revisar mis archivos' : canFix && submitError.fieldIds?.length ? 'Corregir respuestas' : 'Volver al formulario'}
            </button>
          )}
          {submitError.retryable && (
            <button
              type="button"
              onClick={() => {
                setSubmitError(null);
                setPhase('form');
              }}
              class="min-h-11 rounded-lg border border-(--color-line) bg-(--color-paper-raised) px-6 text-[15px] font-medium text-(--color-ink)"
            >
              Revisar mis respuestas
            </button>
          )}
        </div>
      </div>
    );
  }

  if (phase === 'eligibility-notice') {
    return (
      <div ref={topRef}>
        <EligibilityNotice
          reasons={evaluateEligibility(values).reasons}
          onGoBack={() => {
            setPhase('form');
            goToStep(REQUISITOS_INDEX);
          }}
          onContinueAnyway={() => {
            setPhase('form');
            setStep((s) => Math.min(s + 1, sections.length - 1));
            scrollTop();
          }}
        />
      </div>
    );
  }

  return (
    <div ref={topRef}>
      <ProgressBar
        current={step}
        total={sections.length}
        title={section.title}
        eyebrow={section.eyebrow}
        savedLabel={savedLabel}
      />

      <div class="mx-auto max-w-lg px-4 py-5">
        {resumeAvailable && (
          <div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-(--color-forest-light) bg-[#eef3f0] px-3.5 py-3 text-sm text-(--color-ink)">
            <span>Encontramos respuestas guardadas de una vez anterior. Seguimos donde quedaste.</span>
            <div class="flex gap-3">
              <button type="button" onClick={dismissResumeBanner} class="shrink-0 whitespace-nowrap font-medium underline">
                Seguir aquí
              </button>
              <button
                type="button"
                onClick={() => {
                  discardDraft();
                  setStep(0);
                }}
                class="shrink-0 whitespace-nowrap underline"
              >
                Empezar de nuevo
              </button>
            </div>
          </div>
        )}

        {filesNotSaved && (
          <p class="mb-5 rounded-lg border border-(--color-line) bg-(--color-paper-raised) px-3.5 py-3 text-sm text-(--color-ink)">
            No pudimos guardar tus archivos adjuntos en este dispositivo. Si recargas la página tendrás que volver a
            adjuntarlos; el resto de tus respuestas sí se guarda.
          </p>
        )}

        {step === 0 && !resumeAvailable && (
          <div class="mb-5 flex flex-col gap-2">
            <span class="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#eef3f0] px-3 py-1 text-xs font-medium text-(--color-forest)">
              ⏱ Tiempo estimado: 5 minutos
            </span>
            <p class="text-[15px] text-(--color-slate)">
              Son unas 60 preguntas, pero la mayoría son cortas y varias no te van a aplicar. Una familia toma en
              promedio entre 35 y 40 respuestas. Puedes cerrar esta página en cualquier momento — tus respuestas se
              guardan solas en este dispositivo.
            </p>
          </div>
        )}

        {section.description && <p class="mb-5 text-[15px] text-(--color-slate)">{section.description}</p>}

        <form
          class="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            handleContinue();
          }}
        >
          {visibleFields.map((field) => (
            <FieldRenderer
              key={field.id}
              field={field}
              values={values}
              errors={errors}
              required={isFieldRequired(field, values)}
              onChange={handleFieldChange}
            />
          ))}
        </form>
      </div>

      <div class="sticky bottom-0 border-t border-(--color-line) bg-(--color-paper)/95 px-4 py-3 backdrop-blur-sm">
        <div class="mx-auto flex max-w-lg gap-3">
          <button
            type="button"
            onClick={handleBack}
            disabled={step === 0}
            class="min-h-12 rounded-lg border border-(--color-line) bg-(--color-paper-raised) px-5 text-[15px] font-medium text-(--color-ink) disabled:opacity-40"
          >
            Atrás
          </button>
          <button type="button" onClick={handleContinue} class="min-h-12 flex-1 rounded-lg bg-(--color-brick) px-5 text-[15px] font-semibold text-white">
            {step === sections.length - 1 ? 'Enviar postulación' : 'Continuar'}
          </button>
        </div>
      </div>
    </div>
  );
}