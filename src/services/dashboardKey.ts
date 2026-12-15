// The dashboard password, asked once per browser (AccessGate) and sent with every call.
const STORAGE_KEY = 'giftingDashboardKey';
const DENIED_EVENT = 'dashboard-access-denied';

export const getDashboardKey = (): string | null => localStorage.getItem(STORAGE_KEY);
export const setDashboardKey = (key: string): void => localStorage.setItem(STORAGE_KEY, key.trim());
export const clearDashboardKey = (): void => localStorage.removeItem(STORAGE_KEY);

// Wrong or changed password: forget it so the password box shows again.
export function signalAccessDenied(): void {
  clearDashboardKey();
  window.dispatchEvent(new Event(DENIED_EVENT));
}

export function onAccessDenied(handler: () => void): () => void {
  window.addEventListener(DENIED_EVENT, handler);
  return () => window.removeEventListener(DENIED_EVENT, handler);
}
