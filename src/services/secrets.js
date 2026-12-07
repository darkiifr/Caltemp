import { invoke } from '@tauri-apps/api/core';

/**
 * Secrets (CalDAV passwords) are kept by the native layer in the OS credential
 * store. They never enter settings.json, exports or Dexter's context.
 */
const isTauri = () => typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

export async function setSecret(key, value) {
  if (!isTauri()) throw new Error('Le coffre de secrets n’est disponible que dans l’application.');
  return invoke('secret_set', { key, value });
}

export async function getSecret(key) {
  if (!isTauri()) return null;
  return invoke('secret_get', { key });
}

export async function deleteSecret(key) {
  if (!isTauri()) return;
  await invoke('secret_delete', { key });
}

export const caldavSecretKey = (accountId) => `caldav-${String(accountId).replace(/[^A-Za-z0-9_.-]/g, '_')}`;
