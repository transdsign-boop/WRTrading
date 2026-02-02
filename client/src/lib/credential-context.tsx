import { createContext, useContext, useState, useEffect, ReactNode } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";

interface Credential {
  id: string;
  name: string;
  exchange: string;
  isActive: boolean;
  demo: boolean;
  testnet: boolean;
  challengeType: string;
  dailyDrawdownLimit: string;
  maxDrawdownLimit: string;
  profitTarget: string;
  maxRiskPerTrade: string;
  maxMarginPercent: string;
  maxNotionalMultiple: string;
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
const PREF_KEY = "selectedCredentialId";

export function CredentialProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [selectedCredentialId, setSelectedCredentialId] = useState<string | null>(() => {
    // Load from localStorage on initial render for immediate response
    if (typeof window !== "undefined") {
      return localStorage.getItem(STORAGE_KEY) || null;
    }
    return null;
  });

  // Fetch all credentials
  const { data: credentials = [], isLoading: credentialsLoading } = useQuery<Credential[]>({
    queryKey: ["credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to fetch credentials");
      return res.json();
    },
    refetchInterval: 30000, // Refresh every 30 seconds
  });

  // Fetch saved preference from server (syncs across dev/published)
  const { data: serverPreference, isLoading: prefLoading } = useQuery({
    queryKey: ["preference", PREF_KEY],
    queryFn: async () => {
      const res = await fetch(`/api/preferences/${PREF_KEY}`);
      if (!res.ok) throw new Error("Failed to fetch preference");
      const data = await res.json();
      if (data.value) {
        try {
          return JSON.parse(data.value) as string;
        } catch {
          return null;
        }
      }
      return null;
    },
    staleTime: 30 * 1000,
  });

  // Mutation to save preference to server
  const savePreference = useMutation({
    mutationFn: async (value: string) => {
      const res = await fetch(`/api/preferences/${PREF_KEY}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ value }),
      });
      if (!res.ok) throw new Error("Failed to save preference");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["preference", PREF_KEY] });
    },
  });

  // Sync server preference to local state when loaded
  useEffect(() => {
    if (serverPreference && credentials.length > 0) {
      // Only use server preference if the credential still exists
      const credentialExists = credentials.some(c => c.id === serverPreference);
      if (credentialExists && serverPreference !== selectedCredentialId) {
        setSelectedCredentialId(serverPreference);
        localStorage.setItem(STORAGE_KEY, serverPreference);
      }
    }
  }, [serverPreference, credentials]);

  // Set initial selected credential (from localStorage/server, active one, or first one)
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
        // Save to server
        savePreference.mutate(initialId);
      }
    }
  }, [credentials, selectedCredentialId]);

  // Persist selection to localStorage AND server when it changes
  const handleSetSelectedCredentialId = (id: string) => {
    setSelectedCredentialId(id);
    if (typeof window !== "undefined") {
      localStorage.setItem(STORAGE_KEY, id);
    }
    // Save to server for cross-environment sync
    savePreference.mutate(id);
  };

  const selectedCredential = credentials.find(c => c.id === selectedCredentialId) || null;

  return (
    <CredentialContext.Provider
      value={{
        selectedCredentialId,
        setSelectedCredentialId: handleSetSelectedCredentialId,
        credentials,
        selectedCredential,
        isLoading: credentialsLoading || prefLoading,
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
