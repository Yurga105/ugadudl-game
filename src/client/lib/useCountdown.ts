import { useEffect, useState } from 'react';

export function useCountdown(endsAt: number | null): number {
  const [remainingMs, setRemainingMs] = useState(() => (endsAt ? Math.max(0, endsAt - Date.now()) : 0));

  useEffect(() => {
    if (!endsAt) {
      setRemainingMs(0);
      return;
    }
    const update = () => setRemainingMs(Math.max(0, endsAt - Date.now()));
    update();
    const interval = window.setInterval(update, 200);
    return () => window.clearInterval(interval);
  }, [endsAt]);

  return remainingMs;
}
