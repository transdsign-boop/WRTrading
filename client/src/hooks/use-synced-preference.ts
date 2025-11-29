import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState, useRef } from "react";

/**
 * Hook that syncs a preference between localStorage and the database.
 * localStorage is the source of truth for immediate UI response.
 * Server is used for cross-device sync and persistence.
 *
 * @param key - The preference key
 * @param defaultValue - Default value if not set
 * @returns [value, setValue, isLoading] - Current value, setter function, and loading state
 */
export function useSyncedPreference<T>(
  key: string,
  defaultValue: T
): [T, (value: T) => void, boolean] {
  const localStorageKey = `pref_${key}`;
  const hasInitialized = useRef(false);
  const [isLoading, setIsLoading] = useState(false);

  // Local state initialized from localStorage for immediate UI response
  const [localValue, setLocalValue] = useState<T>(() => {
    if (typeof window === "undefined") return defaultValue;
    const stored = localStorage.getItem(localStorageKey);
    if (stored) {
      try {
        return JSON.parse(stored) as T;
      } catch {
        return defaultValue;
      }
    }
    return defaultValue;
  });

  // Mutation to save to server (fire and forget, no refetch)
  const mutation = useMutation({
    mutationFn: async (value: T) => {
      const res = await fetch(`/api/preferences/${key}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      if (!res.ok) throw new Error("Failed to save preference");
      return res.json();
    },
  });

  // On first mount only: if localStorage is empty, fetch from server as bootstrap
  useEffect(() => {
    if (hasInitialized.current) return;
    hasInitialized.current = true;

    const stored = localStorage.getItem(localStorageKey);
    if (stored) {
      // localStorage has data, no need to fetch from server
      return;
    }

    // No localStorage data - fetch from server as initial bootstrap
    setIsLoading(true);
    fetch(`/api/preferences/${key}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.value) {
          try {
            const parsed = JSON.parse(data.value) as T;
            setLocalValue(parsed);
            localStorage.setItem(localStorageKey, JSON.stringify(parsed));
          } catch {
            // Invalid JSON, use default
          }
        }
      })
      .catch(() => {
        // Fetch failed, use default
      })
      .finally(() => {
        setIsLoading(false);
      });
  }, [key, localStorageKey]);

  // Setter that updates both local and server
  const setValue = (value: T) => {
    setLocalValue(value);
    localStorage.setItem(localStorageKey, JSON.stringify(value));
    mutation.mutate(value);
  };

  return [localValue, setValue, isLoading];
}

/**
 * Hook to load all preferences at once (for initial sync)
 */
export function useAllPreferences() {
  return useQuery({
    queryKey: ["preferences-all"],
    queryFn: async () => {
      const res = await fetch("/api/preferences");
      if (!res.ok) throw new Error("Failed to fetch preferences");
      return res.json() as Promise<Record<string, string>>;
    },
    staleTime: 60 * 1000, // 1 minute
  });
}
