import { useEffect, useState } from 'react';

/** Native visibility is authoritative when audio keeps background throttling off. */
export function useWindowVisibility(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!window.mosspuff) return;
    let current = true;
    let received = false;
    const unsubscribe = window.mosspuff.onWindowVisibilityChanged((next) => {
      received = true;
      setVisible(next);
    });
    void window.mosspuff.getWindowVisibility().then((next) => {
      if (current && !received) setVisible(next);
    }).catch(() => {});
    return () => { current = false; unsubscribe(); };
  }, []);
  return visible;
}
