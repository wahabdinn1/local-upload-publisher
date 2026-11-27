"use client";

import { useSyncExternalStore } from "react";

const wibTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Jakarta",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

function formatWibClock(): string {
  const parts = wibTimeFormatter.formatToParts(new Date());
  const hour = parts.find((p) => p.type === "hour")?.value ?? "00";
  const minute = parts.find((p) => p.type === "minute")?.value ?? "00";
  const second = parts.find((p) => p.type === "second")?.value ?? "00";
  return `${hour}:${minute}:${second} WIB`;
}

let cachedLabel = "";
const listeners = new Set<() => void>();
let intervalId: number | null = null;

function notify() {
  const next = formatWibClock();
  if (next !== cachedLabel) {
    cachedLabel = next;
    for (const listener of listeners) {
      listener();
    }
  }
}

function subscribe(listener: () => void) {
  if (!cachedLabel) {
    cachedLabel = formatWibClock();
  }
  listeners.add(listener);
  if (intervalId === null) {
    intervalId = window.setInterval(notify, 1000);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
  };
}

function getSnapshot() {
  if (!cachedLabel) {
    cachedLabel = formatWibClock();
  }
  return cachedLabel;
}

function getServerSnapshot() {
  return "--:--:-- WIB";
}

export function WibClock() {
  const label = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  return (
    <span
      className="tabular-num hidden font-mono text-xs font-bold text-foreground whitespace-nowrap lg:inline"
      aria-label="Current Asia/Jakarta time"
    >
      {label}
    </span>
  );
}
