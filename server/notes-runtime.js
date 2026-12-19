/**
 * NetWatch — بارگذاری امن ماژول‌های TypeScript نگار در همان فرآیند.
 * ثبت tsx فقط یک بار انجام می‌شود و هم پل مسیرها و هم پشتیبان‌گیری از آن
 * استفاده می‌کنند تا ماژول‌های نگار (و اتصال PGlite) در یک نمونه مشترک باشند.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const notesSrc = path.resolve(here, 'notes/src');

let tsxReady = null;

export function ensureTsx() {
  if (!tsxReady) {
    tsxReady = import('tsx/esm/api').then(({ register }) => {
      register();
    });
  }
  return tsxReady;
}

export async function loadNotesModule(relativePath) {
  await ensureTsx();
  return import(pathToFileURL(path.resolve(notesSrc, relativePath)).href);
}
