"use client";

import { useEffect, useState } from "react";

export function WorkerStatusPill({ initialOnline }: { initialOnline: boolean }) {
  const [online, setOnline] = useState(initialOnline);
  const [prevInitial, setPrevInitial] = useState(initialOnline);
  if (initialOnline !== prevInitial) {
    setPrevInitial(initialOnline);
    setOnline(initialOnline);
  }

  useEffect(() => {
    function handleStatus(event: Event) {
      const detail = (event as CustomEvent<{ workerOnline?: boolean }>).detail;
      if (typeof detail?.workerOnline === "boolean") {
        setOnline(detail.workerOnline);
      }
    }
    window.addEventListener("hubz:worker-status", handleStatus);
    return () => window.removeEventListener("hubz:worker-status", handleStatus);
  }, []);

  return (
    <span
      className={
        online
          ? "pill-success shrink-0 whitespace-nowrap rounded-base px-2.5 py-0.5 font-bold"
          : "pill-neutral shrink-0 whitespace-nowrap rounded-base px-2.5 py-0.5 font-bold"
      }
    >
      <span className="sm:hidden">{online ? "Online" : "Standby"}</span>
      <span className="hidden sm:inline">{online ? "Worker online" : "Worker standby"}</span>
    </span>
  );
}
