import { useEffect } from "react";

// A restored page must wait for the sailor to resume. Do not catch up unseen seconds.
export function usePauseOnLeave(pause: () => void) {
  useEffect(() => {
    const check = () => { if (document.hidden) pause(); };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pagehide", pause);
    check();
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("pagehide", pause);
    };
  }, [pause]);
}
