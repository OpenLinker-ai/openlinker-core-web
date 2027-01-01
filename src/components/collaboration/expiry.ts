"use client";

import { useEffect, useState } from "react";

export function useExpiredAt(stamp?:string | null) {
  const deadline = stamp ? Date.parse(stamp) : 0;
  const [clock,setClock] = useState(() => Date.now());
  useEffect(() => {
    if (!deadline || clock >= deadline) return;
    const delay = Math.max(0,Math.min(2147483647,deadline - Date.now()));
    const timer = setTimeout(() => setClock(Date.now()),delay);
    return () => clearTimeout(timer);
  },[deadline,clock]);
  return Boolean(stamp) && (!Number.isFinite(deadline) || clock >= deadline);
}
