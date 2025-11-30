import { useMutation } from "@tanstack/react-query";
import { useEffect, useState, useRef } from "react";

/**
 * Hook that syncs a preference between localStorage and the database.
 * Server is the source of truth - always fetches on mount.
 * localStorage is used for immediate display while server loads.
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
  const [isLoading, setIsLoading] = useState(true);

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
      if (!res.ok) {
        const errorText = await res.text();
        console.error(`Failed to save preference ${key}:`, errorText);
        throw new Error("Failed to save preference");
      }
      return res.json();
    },
    onError: (error) => {
      console.error(`Error saving preference ${key}:`, error);
    },
  });

  // On first mount: always fetch from server to get the latest value
  useEffect(() => {
    if (hasInitialized.current) return;
    hasInitialized.current = true;

    // Always fetch from server to sync across environments
    fetch(`/api/preferences/${key}`)
      .then(res => res.ok ? res.json() : null)
      .then(data => {
        if (data?.value) {
          try {
            const parsed = JSON.parse(data.value) as T;
            setLocalValue(parsed);
            localStorage.setItem(localStorageKey, JSON.stringify(parsed));
          } catch {
            // Invalid JSON, use existing local value
          }
        }
      })
      .catch(() => {
        // Fetch failed, keep using local value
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
