import { createContext, useContext, useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

type Theme = "dark" | "light";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
};

type ThemeProviderState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

const initialState: ThemeProviderState = {
  theme: "dark",
  setTheme: () => null,
};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

const PREF_KEY = "theme";
const LOCAL_STORAGE_KEY = "aster-trade-theme";

export function ThemeProvider({
  children,
  defaultTheme = "dark",
  ...props
}: ThemeProviderProps) {
  const queryClient = useQueryClient();

  // Initialize from localStorage for immediate response
  const [theme, setThemeState] = useState<Theme>(
    () => (localStorage.getItem(LOCAL_STORAGE_KEY) as Theme) || defaultTheme
  );

  // Fetch from server (syncs across dev/published)
  const { data: serverTheme } = useQuery({
    queryKey: ["preference", PREF_KEY],
    queryFn: async () => {
      const res = await fetch(`/api/preferences/${PREF_KEY}`);
      if (!res.ok) return null;
      const data = await res.json();
      if (data.value) {
        try {
          return JSON.parse(data.value) as Theme;
        } catch {
          return null;
        }
      }
      return null;
    },
    staleTime: 60 * 1000,
  });

  // Mutation to save theme to server
  const saveThemeMutation = useMutation({
    mutationFn: async (value: Theme) => {
      const res = await fetch(`/api/preferences/${PREF_KEY}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      if (!res.ok) throw new Error("Failed to save theme");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preference", PREF_KEY] });
    },
  });

  // Sync server theme to local state when loaded
  useEffect(() => {
    if (serverTheme && serverTheme !== theme) {
      setThemeState(serverTheme);
      localStorage.setItem(LOCAL_STORAGE_KEY, serverTheme);
    }
  }, [serverTheme]);

  // Apply theme to document
  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");
    root.classList.add(theme);
  }, [theme]);

  const value = {
    theme,
    setTheme: (newTheme: Theme) => {
      setThemeState(newTheme);
      localStorage.setItem(LOCAL_STORAGE_KEY, newTheme);
      saveThemeMutation.mutate(newTheme);
    },
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");

  return context;
};
