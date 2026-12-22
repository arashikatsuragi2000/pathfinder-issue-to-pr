import { useEffect, useState } from "react";
import type { JobEvent } from "../../src/core/types.js";

export type Connection = "connecting" | "live" | "ended" | "retrying" | "error";

export function useJobEvents(id: string, onStage: () => void) {
  const [events, setEvents] = useState<JobEvent[]>([]);
  const [connection, setConnection] = useState<Connection>("connecting");

  useEffect(() => {
    setEvents([]);
    setConnection("connecting");
    const source = new EventSource(`/api/jobs/${id}/events`);
    source.onopen = () => setConnection("live");
    source.onmessage = (m) => {
      const e = JSON.parse(m.data) as JobEvent;
      setEvents((prev) => [...prev, e]);
      if (e.type === "stage") onStage();
    };
    source.addEventListener("end", () => { source.close(); setConnection("ended"); onStage(); });
    // 切断時はブラウザが自動で再接続し、続きから受け取る。CLOSEDは再接続されない失敗
    source.onerror = () => setConnection(source.readyState === EventSource.CLOSED ? "error" : "retrying");
    return () => source.close();
  }, [id, onStage]);

  return { events, connection };
}
