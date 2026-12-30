import { useEffect, useState } from "react";

/** State persisted in this browser's localStorage (stays on this PC). */
export function useStored<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw == null ? null : JSON.parse(raw);
      if (parsed == null) return initial;
      // Merge objects so settings saved by older versions get new defaults
      if (initial && typeof initial === "object" && !Array.isArray(initial)) return { ...initial, ...parsed };
      return parsed as T;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage unavailable: keep working in memory
    }
  }, [key, value]);

  return [value, setValue] as const;
}
