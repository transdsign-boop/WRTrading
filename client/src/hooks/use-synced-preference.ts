import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/**
 * Hook that syncs a preference between localStorage and the database.
 * This ensures the same settings are used in both dev and published versions.
 *
 * @param key - The preference key
 * @param defaultValue - Default value if not set
 * @returns [value, setValue, isLoading] - Current value, setter function, and loading state
 */
export function useSyncedPreference<T>(
  key: string,
  defaultValue: T
): [T, (value: T) => void, boolean] {
  const queryClient = useQueryClient();
  const localStorageKey = `pref_${key}`;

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

  // Fetch from server
  const { data: serverValue, isLoading } = useQuery({
    queryKey: ["preference", key],
    queryFn: async () => {
      const res = await fetch(`/api/preferences/${key}`);
      if (!res.ok) throw new Error("Failed to fetch preference");
      const data = await res.json();
      if (data.value) {
        try {
          return JSON.parse(data.value) as T;
        } catch {
          return null;
        }
      }
      return null;
    },
    staleTime: 30 * 1000, // 30 seconds
  });

  // Mutation to save to server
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preference", key] });
    },
  });

  // Sync server value to local state when loaded
  useEffect(() => {
    if (serverValue !== undefined && serverValue !== null) {
      setLocalValue(serverValue);
      localStorage.setItem(localStorageKey, JSON.stringify(serverValue));
    }
  }, [serverValue, localStorageKey]);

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
