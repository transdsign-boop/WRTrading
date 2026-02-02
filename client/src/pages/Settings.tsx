import { StrategyConfig } from "@/components/trading/StrategyConfig";
import { ApiKeyForm } from "@/components/ApiKeyForm";
import { ConnectionStatus } from "@/components/ConnectionStatus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useState, useRef } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import type { InsertApiCredential } from "@shared/schema";
import { Edit2, Trash2, Shield, Fingerprint, Clock } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCredentialContext } from "@/lib/credential-context";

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

const CHALLENGE_PRESETS: Record<string, { daily: string; max: string; profit: string; risk: string }> = {
  "2-step": { daily: "5.00", max: "10.00", profit: "10.00", risk: "3.00" },
  "1-step": { daily: "4.00", max: "6.00", profit: "10.00", risk: "3.00" },
  "funded": { daily: "5.00", max: "10.00", profit: "5.00", risk: "3.00" },
};

export default function Settings() {
  const [activeSection, setActiveSection] = useState<"account" | "strategy" | "security">("account");
  const [isLoading, setIsLoading] = useState(false);
  const [editingCredential, setEditingCredential] = useState<Credential | null>(null);
  const [editForm, setEditForm] = useState({ name: "", apiKey: "", apiSecret: "" });
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { selectedCredentialId } = useCredentialContext();
  const { changePin, isBiometricAvailable, isBiometricEnabled, setupBiometric, disableBiometric, autoLogoutMinutes, setAutoLogoutMinutes } = useAuth();
  const [isSettingUpBiometric, setIsSettingUpBiometric] = useState(false);

  // PIN change state
  const [currentPin, setCurrentPin] = useState(["", "", "", ""]);
  const [newPin, setNewPin] = useState(["", "", "", ""]);
  const [confirmPin, setConfirmPin] = useState(["", "", "", ""]);
  const currentPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const newPinRefs = useRef<(HTMLInputElement | null)[]>([]);
  const confirmPinRefs = useRef<(HTMLInputElement | null)[]>([]);

  // Credentials
  const { data: credentials = [] } = useQuery<Credential[]>({
    queryKey: ["/api/credentials"],
    queryFn: async () => {
      const res = await fetch("/api/credentials");
      if (!res.ok) throw new Error("Failed to fetch credentials");
      return res.json();
    },
  });

  const createCredentialMutation = useMutation({
    mutationFn: async (data: InsertApiCredential) => {
      setIsLoading(true);
      const res = await fetch("/api/credentials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const error = await res.json();
        throw new Error(error.message || "Failed to create credential");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/credentials"] });
      toast({ title: "Credential Created", description: "API credentials saved successfully" });
      setIsLoading(false);
    },
    onError: (error: Error) => {
      toast({ title: "Error", description: error.message, variant: "destructive" });
      setIsLoading(false);
    },
  });

  const deleteCredentialMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/credentials/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete credential");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/credentials"] });
      toast({ title: "Credential Deleted" });
    },
  });

  const updateCredentialMutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: any }) => {
      const res = await fetch(`/api/credentials/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("Failed to update credential");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/credentials"] });
      setEditingCredential(null);
      toast({ title: "Credential Updated" });
    },
  });

  const handlePinChange = (
    index: number,
    value: string,
    pins: string[],
    setPins: (p: string[]) => void,
    refs: React.MutableRefObject<(HTMLInputElement | null)[]>
  ) => {
    if (value.length > 1) return;
    const newPins = [...pins];
    newPins[index] = value;
    setPins(newPins);
    if (value && index < 3) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleChangePinSubmit = () => {
    const current = currentPin.join("");
    const newPinStr = newPin.join("");
    const confirm = confirmPin.join("");

    if (newPinStr !== confirm) {
      toast({ title: "Error", description: "New PINs don't match", variant: "destructive" });
      return;
    }

    const result = changePin(current, newPinStr);
    if (result.success) {
      toast({ title: "PIN Changed", description: "Your PIN has been updated" });
      setCurrentPin(["", "", "", ""]);
      setNewPin(["", "", "", ""]);
      setConfirmPin(["", "", "", ""]);
    } else {
      toast({ title: "Error", description: result.error, variant: "destructive" });
    }
  };

  const sections = [
    { id: "account" as const, label: "Account" },
    { id: "strategy" as const, label: "Strategy" },
    { id: "security" as const, label: "Security" },
  ];

  return (
    <div className="space-y-6">
      {/* Section Tabs */}
      <div className="flex items-center gap-6 border-b border-zinc-800 pb-2">
        {sections.map((section) => (
          <button
            key={section.id}
            onClick={() => setActiveSection(section.id)}
            className={`text-sm font-light tracking-wide pb-2 transition-all ${
              activeSection === section.id
                ? "text-foreground border-b-2 border-amber-500"
                : "text-zinc-500 hover:text-zinc-300"
            }`}
          >
            {section.label}
          </button>
        ))}
      </div>

      {/* Account Section */}
      {activeSection === "account" && (
        <div className="space-y-6">
          {/* Add New Credential */}
          <ApiKeyForm
            onSubmit={(data) => createCredentialMutation.mutate(data)}
            isLoading={isLoading}
          />

          {/* Existing Credentials */}
          {credentials.length > 0 && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
              <h3 className="text-sm font-medium text-zinc-300">Saved Credentials</h3>
              {credentials.map((cred) => (
                <div key={cred.id} className="flex items-center justify-between p-3 rounded-lg bg-zinc-800/50 border border-zinc-700/50">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-zinc-200">{cred.name}</span>
                      {cred.demo && <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400">DEMO</span>}
                      {cred.testnet && <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-400">TESTNET</span>}
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-700 text-zinc-400 uppercase">
                        {cred.challengeType || "2-step"}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-500 font-mono">{cred.apiKeyPreview}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => {
                        setEditingCredential(cred);
                        setEditForm({ name: cred.name, apiKey: "", apiSecret: "" });
                      }}
                    >
                      <Edit2 className="w-3 h-3" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-red-400 hover:text-red-300"
                      onClick={() => deleteCredentialMutation.mutate(cred.id)}
                    >
                      <Trash2 className="w-3 h-3" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Connection Status */}
          <ConnectionStatus isConnected={true} />
        </div>
      )}

      {/* Strategy Section */}
      {activeSection === "strategy" && (
        <StrategyConfig />
      )}

      {/* Security Section */}
      {activeSection === "security" && (
        <div className="space-y-6">
          {/* Change PIN */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-medium text-zinc-300">Change PIN</h3>
            </div>
            <div className="space-y-3">
              <PinInput label="Current PIN" pins={currentPin} setPins={setCurrentPin} refs={currentPinRefs} onChange={handlePinChange} />
              <PinInput label="New PIN" pins={newPin} setPins={setNewPin} refs={newPinRefs} onChange={handlePinChange} />
              <PinInput label="Confirm PIN" pins={confirmPin} setPins={setConfirmPin} refs={confirmPinRefs} onChange={handlePinChange} />
              <Button onClick={handleChangePinSubmit} className="w-full" size="sm">Change PIN</Button>
            </div>
          </div>

          {/* Biometric */}
          {isBiometricAvailable && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Fingerprint className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-medium text-zinc-300">Biometric Login</h3>
              </div>
              <p className="text-xs text-zinc-500">
                {isBiometricEnabled ? "Biometric login is enabled" : "Enable fingerprint or face ID for quick login"}
              </p>
              {isBiometricEnabled ? (
                <Button variant="outline" size="sm" onClick={disableBiometric}>Disable Biometric</Button>
              ) : (
                <Button
                  size="sm"
                  disabled={isSettingUpBiometric}
                  onClick={async () => {
                    setIsSettingUpBiometric(true);
                    const result = await setupBiometric();
                    setIsSettingUpBiometric(false);
                    if (result.success) {
                      toast({ title: "Biometric Enabled" });
                    } else {
                      toast({ title: "Error", description: result.error, variant: "destructive" });
                    }
                  }}
                >
                  {isSettingUpBiometric ? "Setting up..." : "Enable Biometric"}
                </Button>
              )}
            </div>
          )}

          {/* Auto-logout */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-medium text-zinc-300">Auto-Lock</h3>
            </div>
            <Select value={String(autoLogoutMinutes)} onValueChange={(v) => setAutoLogoutMinutes(parseInt(v))}>
              <SelectTrigger className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="0">Disabled</SelectItem>
                <SelectItem value="5">5 minutes</SelectItem>
                <SelectItem value="15">15 minutes</SelectItem>
                <SelectItem value="30">30 minutes</SelectItem>
                <SelectItem value="60">1 hour</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      {/* Edit Credential Dialog */}
      <Dialog open={!!editingCredential} onOpenChange={() => setEditingCredential(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Credential</DialogTitle>
            <DialogDescription>Update your API credential details</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label>Name</Label>
              <Input
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
              />
            </div>
            <div>
              <Label>API Key (leave blank to keep current)</Label>
              <Input
                type="password"
                value={editForm.apiKey}
                onChange={(e) => setEditForm({ ...editForm, apiKey: e.target.value })}
                placeholder="Leave blank to keep current"
              />
            </div>
            <div>
              <Label>API Secret (leave blank to keep current)</Label>
              <Input
                type="password"
                value={editForm.apiSecret}
                onChange={(e) => setEditForm({ ...editForm, apiSecret: e.target.value })}
                placeholder="Leave blank to keep current"
              />
            </div>
            <Button
              className="w-full"
              onClick={() => {
                if (!editingCredential) return;
                const data: any = { name: editForm.name };
                if (editForm.apiKey) data.apiKey = editForm.apiKey;
                if (editForm.apiSecret) data.apiSecret = editForm.apiSecret;
                updateCredentialMutation.mutate({ id: editingCredential.id, data });
              }}
            >
              Save Changes
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PinInput({
  label,
  pins,
  setPins,
  refs,
  onChange,
}: {
  label: string;
  pins: string[];
  setPins: (p: string[]) => void;
  refs: React.MutableRefObject<(HTMLInputElement | null)[]>;
  onChange: (i: number, v: string, p: string[], sp: (p: string[]) => void, r: React.MutableRefObject<(HTMLInputElement | null)[]>) => void;
}) {
  return (
    <div>
      <Label className="text-xs text-zinc-400">{label}</Label>
      <div className="flex gap-2 mt-1">
        {pins.map((digit, i) => (
          <Input
            key={i}
            ref={(el) => { refs.current[i] = el; }}
            type="password"
            inputMode="numeric"
            maxLength={1}
            value={digit}
            onChange={(e) => onChange(i, e.target.value, pins, setPins, refs)}
            className="w-10 h-10 text-center"
          />
        ))}
      </div>
    </div>
  );
}
