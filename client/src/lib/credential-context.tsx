import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  createdAt: string;
  apiKeyPreview: string;
}

interface CredentialContextType {
  selectedCredentialId: string | null;
  setSelectedCredentialId: (id: string) => void;
  credentials: Credential[];
  selectedCredential: Credential | null;
  isLoading: boolean;
}

const CredentialContext = createContext<CredentialContextType | undefined>(undefined);

const STORAGE_KEY = "selectedCredentialId";

export function CredentialProvider({ children }: { children: ReactNode }) {
  const [selectedCredentialId, setSelectedCredentialId] = useState<string | null>(() => {
    // Load from localStorage on initial render
    if (typeof window !== "undefined") {
      return localStorage.getItem(STORAGE_KEY) || null;
    }
    return null;
  });

  // Fetch all credentials
  const { data: credentials = [], isLoading } = useQuery<Credential[]>({
    queryKey: ["credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to fetch credentials");
      return res.json();
    },
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Set initial selected credential (from localStorage, active one, or first one)
  useEffect(() => {
    if (credentials.length > 0) {
      // Validate that the currently selected credential still exists
      const currentStillExists = selectedCredentialId && credentials.some(c => c.id === selectedCredentialId);

      if (!currentStillExists) {
        // Current selection is invalid or missing, choose a new one
        const active = credentials.find(c => c.isActive);
        const initialId = active?.id || credentials[0].id;
        setSelectedCredentialId(initialId);
        localStorage.setItem(STORAGE_KEY, initialId);
      }
    }
  }, [credentials, selectedCredentialId]);

  // Persist selection to localStorage when it changes
  const handleSetSelectedCredentialId = (id: string) => {
    setSelectedCredentialId(id);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, id);
    }
  };

  const selectedCredential = credentials.find(c => c.id === selectedCredentialId) || null;

  return (
    <CredentialContext.Provider
      value={{
        selectedCredentialId,
        setSelectedCredentialId: handleSetSelectedCredentialId,
        credentials,
        selectedCredential,
        isLoading,
      }}
    >
      {children}
    </CredentialContext.Provider>
  );
}

export function useCredentialContext() {
  const context = useContext(CredentialContext);
  if (context === undefined) {
    throw new Error("useCredentialContext must be used within a CredentialProvider");
  }
  return context;
}
