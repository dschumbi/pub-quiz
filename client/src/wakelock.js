// Hält den Bildschirm wach, solange aktiv (Screen Wake Lock API).
// Der Browser gibt die Sperre frei, sobald die Seite unsichtbar wird; deshalb
// wird sie beim Zurückkehren und bei jeder Berührung neu angefordert.
import { useEffect } from 'react';

export function useWakeLock(active) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock = null;
    let stopped = false;
    const request = async () => {
      if (stopped || (lock && !lock.released) || document.visibilityState !== 'visible') return;
      try {
        lock = await navigator.wakeLock.request('screen');
        if (stopped) lock.release().catch(() => {});
      } catch { /* z. B. Energiesparmodus: dann eben nicht */ }
    };
    request();
    document.addEventListener('visibilitychange', request);
    document.addEventListener('pointerdown', request);
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', request);
      document.removeEventListener('pointerdown', request);
      if (lock) lock.release().catch(() => {});
    };
  }, [active]);
}
