/**
 * Persistencia de archivos adjuntos en IndexedDB (localStorage no sirve:
 * ~5 MB y solo strings). Sin dependencias. Todo es "best effort": si
 * IndexedDB no existe, está bloqueado (modo privado) o se llena la cuota,
 * las funciones no lanzan; el formulario sigue funcionando y la UI avisa
 * que hay que volver a adjuntar.
 */
import type { FormValues } from '../data/types';

const DB_NAME = 'coral-terremoto-form';
const STORE = 'files';
const DB_VERSION = 1;

interface StoredFile {
  name: string;
  type: string;
  lastModified: number;
  blob: Blob;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB no disponible'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB bloqueado'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function fileFieldsOf(values: FormValues): Record<string, File[]> {
  const out: Record<string, File[]> = {};
  for (const [id, val] of Object.entries(values)) {
    if (Array.isArray(val) && val.length > 0 && val[0] instanceof File) out[id] = val as File[];
  }
  return out;
}

/** Reemplaza lo guardado por los archivos actuales. Devuelve false si falló. */
export async function saveFiles(values: FormValues): Promise<boolean> {
  try {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.clear();
      for (const [id, files] of Object.entries(fileFieldsOf(values))) {
        const payload: StoredFile[] = files.map((f) => ({
          name: f.name,
          type: f.type,
          lastModified: f.lastModified,
          blob: f,
        }));
        store.put(payload, id);
      }
      await done(tx);
      return true;
    } finally {
      db.close();
    }
  } catch {
    return false; // cuota excedida, modo privado, etc.
  }
}

export async function loadFiles(): Promise<Record<string, File[]>> {
  try {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      const keysReq = store.getAllKeys();
      const valsReq = store.getAll();
      await done(tx);
      const out: Record<string, File[]> = {};
      (keysReq.result as string[]).forEach((key, i) => {
        const stored = valsReq.result[i] as StoredFile[];
        if (!Array.isArray(stored)) return;
        out[key] = stored.map((s) => new File([s.blob], s.name, { type: s.type, lastModified: s.lastModified }));
      });
      return out;
    } finally {
      db.close();
    }
  } catch {
    return {};
  }
}

export async function clearFiles(): Promise<void> {
  try {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      await done(tx);
    } finally {
      db.close();
    }
  } catch {
    // nada que limpiar o IndexedDB no disponible
  }
}
