import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Note } from "./Notes";

const SHOW_AFTER_MS = 5_000;
const SERVER_SLEEPS_AFTER_MS = 14 * 60_000;

export function WakeNotice() {
  const client = useQueryClient();
  const waiting = useIsFetching() > 0;
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      const awakeSince = Date.now() - SERVER_SLEEPS_AFTER_MS;
      const answered = client.getQueryCache().getAll().some((q) => q.state.dataUpdatedAt > awakeSince);
      setSlow(!answered);
    }, SHOW_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [waiting, client]);

  return (
    <div className="wake-notice" role="status">
      {waiting && slow && (
        <Note tone="info">
          <p>
            <strong>The server is waking up.</strong> It sleeps when nobody is using CareRoute, so the first load can take
            about a minute.
          </p>
        </Note>
      )}
    </div>
  );
}
