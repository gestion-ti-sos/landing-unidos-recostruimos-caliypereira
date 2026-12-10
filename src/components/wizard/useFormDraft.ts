import { useEffect, useRef, useState } from 'preact/hooks';
import type { FormValues } from '../../data/types';
import { saveDraft, loadDraft, clearDraft } from '../../lib/storage';
import { saveFiles, loadFiles, clearFiles } from '../../lib/file-storage';

const STARTED_AT_STORAGE_KEY = 'sos_todos_unidos_form_started_at';

function readStartedAt(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STARTED_AT_STORAGE_KEY);
    return raw ? Number(raw) : null;
  } catch {
    return null;
  }
}

function writeStartedAt(value: number | null) {
  if (typeof window === 'undefined') return;
  try {
    if (value === null) {
      window.localStorage.removeItem(STARTED_AT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(STARTED_AT_STORAGE_KEY, String(value));
    }
  } catch {
    // localStorage puede fallar (modo privado, cuota, etc.) — no es crítico.
  }
}

export function useFormDraft() {
  const [values, setValues] = useState<FormValues>({});
  const [savedLabel, setSavedLabel] = useState<string | null>(null);
  const [resumeAvailable, setResumeAvailable] = useState(false);
  /** true si hubo archivos que no pudimos guardar/restaurar (hay que re-adjuntar). */
  const [filesNotSaved, setFilesNotSaved] = useState(false);
  const latest = useRef<{ values: FormValues; step: number }>({ values: {}, step: 0 });
  const initialStep = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const labelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasLoaded = useRef(false);
  const startedAtRef = useRef<number>(0);

  // Cargar borrador una sola vez, al montar.
  useEffect(() => {
    const draft = loadDraft();
    if (draft && Object.keys(draft.values).length > 0) {
      setValues(draft.values);
      latest.current = { values: draft.values, step: draft.meta.currentStep ?? 0 };
      initialStep.current = draft.meta.currentStep ?? 0;
      setResumeAvailable(true);
    }

    // Los archivos viven en IndexedDB; se fusionan cuando terminan de leerse.
    loadFiles().then((files) => {
      if (Object.keys(files).length === 0) return;
      setValues((prev) => {
        const next = { ...prev, ...files };
        latest.current = { ...latest.current, values: next };
        return next;
      });
      setResumeAvailable(true);
    });

    // Guardado inmediato al cerrar/recargar/cambiar de pestaña: el debounce
    // de 500 ms perdería los últimos cambios.
    const flush = () => {
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
      if (Object.keys(latest.current.values).length > 0) {
        saveDraft(latest.current.values, latest.current.step);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);

    // El "inicio" se persiste aparte del borrador: si la persona cierra y
    // vuelve a abrir mientras llena el formulario, el tiempo real que
    // mandamos al backend sigue midiendo desde el primer momento en que
    // abrió el formulario (no se reinicia por refrescar la página).
    const existingStartedAt = readStartedAt();
    if (existingStartedAt) {
      startedAtRef.current = existingStartedAt;
    } else {
      const now = Date.now();
      startedAtRef.current = now;
      writeStartedAt(now);
    }

    hasLoaded.current = true;
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  function scheduleSave(nextValues: FormValues, currentStep: number) {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    latest.current = { values: nextValues, step: currentStep };
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      saveDraft(nextValues, currentStep);
      saveFiles(nextValues).then((ok) => setFilesNotSaved(!ok));
      setSavedLabel('Guardado en este dispositivo');
      if (labelTimer.current) clearTimeout(labelTimer.current);
      labelTimer.current = setTimeout(() => setSavedLabel(null), 2500);
    }, 500);
  }

  function updateValue(id: string, value: FormValues[string], currentStep: number) {
    setValues((prev) => {
      const next = { ...prev, [id]: value };
      scheduleSave(next, currentStep);
      return next;
    });
  }

  function updateManyValues(patch: FormValues, currentStep: number) {
    setValues((prev) => {
      const next = { ...prev, ...patch };
      scheduleSave(next, currentStep);
      return next;
    });
  }

  function discardDraft() {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    latest.current = { values: {}, step: 0 };
    clearDraft();
    clearFiles();
    setFilesNotSaved(false);
    setValues({});
    setResumeAvailable(false);
    const now = Date.now();
    startedAtRef.current = now;
    writeStartedAt(now);
  }

  /** Segundos transcurridos desde que la persona abrió el formulario por
   * primera vez. Ojo: mide tiempo real de reloj, no tiempo "activo" — si
   * cierra la pestaña y vuelve dos días después, cuenta esos dos días. */
  function getElapsedSeconds() {
    const start = startedAtRef.current || Date.now();
    return Math.max(0, Math.round((Date.now() - start) / 1000));
  }

  return {
    values,
    updateValue,
    updateManyValues,
    savedLabel,
    resumeAvailable,
    filesNotSaved,
    dismissResumeBanner: () => setResumeAvailable(false),
    initialStep: initialStep.current,
    discardDraft,
    getElapsedSeconds,
  };
}