import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { insertApiCredentialSchema, type InsertApiCredential } from "@shared/schema";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Eye, EyeOff, Key, Shield } from "lucide-react";

// Drizzle-zod generates z.string() for decimal columns, but HTML number inputs
// may return numbers. Extend the schema to accept both and coerce to string.
const coerceString = z.union([z.string(), z.number()]).transform(String);
const formSchema = insertApiCredentialSchema.extend({
  dailyDrawdownLimit: coerceString.optional(),
  maxDrawdownLimit: coerceString.optional(),
  profitTarget: coerceString.optional(),
  maxRiskPerTrade: coerceString.optional(),
  maxMarginPercent: coerceString.optional(),
  maxNotionalMultiple: coerceString.optional(),
});

interface ApiKeyFormProps {
  onSubmit: (data: InsertApiCredential) => void;
  isLoading?: boolean;
}

const CHALLENGE_DEFAULTS: Record<string, { daily: string; max: string; profit: string; risk: string }> = {
  "2-step": { daily: "5.00", max: "10.00", profit: "10.00", risk: "3.00" },
  "1-step": { daily: "4.00", max: "6.00", profit: "10.00", risk: "3.00" },
  "funded": { daily: "5.00", max: "10.00", profit: "5.00", risk: "3.00" },
};

export function ApiKeyForm({ onSubmit, isLoading }: ApiKeyFormProps) {
  const [showApiKey, setShowApiKey] = useState(false);
  const [showApiSecret, setShowApiSecret] = useState(false);

  const form = useForm<InsertApiCredential>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: "",
      apiKey: "",
      apiSecret: "",
      exchange: "bybit",
      demo: true,
      testnet: false,
      isActive: true,
      challengeType: "2-step",
      dailyDrawdownLimit: "5.00",
      maxDrawdownLimit: "10.00",
      profitTarget: "10.00",
      maxRiskPerTrade: "3.00",
      maxMarginPercent: "25.00",
      maxNotionalMultiple: "2.00",
    },
  });

  const handleSubmit = (data: InsertApiCredential) => {
    // Ensure all decimal fields are strings for the server-side Zod schema
    onSubmit({
      ...data,
      dailyDrawdownLimit: String(data.dailyDrawdownLimit ?? "5.00"),
      maxDrawdownLimit: String(data.maxDrawdownLimit ?? "10.00"),
      profitTarget: String(data.profitTarget ?? "10.00"),
      maxRiskPerTrade: String(data.maxRiskPerTrade ?? "3.00"),
      maxMarginPercent: String(data.maxMarginPercent ?? "25.00"),
      maxNotionalMultiple: String(data.maxNotionalMultiple ?? "2.00"),
    });
  };

  const handleChallengeTypeChange = (type: string) => {
    form.setValue("challengeType", type);
    const defaults = CHALLENGE_DEFAULTS[type];
    if (defaults) {
      form.setValue("dailyDrawdownLimit", defaults.daily);
      form.setValue("maxDrawdownLimit", defaults.max);
      form.setValue("profitTarget", defaults.profit);
      form.setValue("maxRiskPerTrade", defaults.risk);
    }
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-4">
      <div className="flex items-center gap-2">
        <Shield className="h-4 w-4 text-amber-400" />
        <h3 className="text-sm font-medium text-zinc-300">Add Bybit Credentials</h3>
      </div>
      <p className="text-xs text-zinc-500">
        Connect your Bybit demo account for HyroTrader challenge trading
      </p>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(handleSubmit)} className="space-y-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="text-xs">Account Name</FormLabel>
                <FormControl>
                  <Input placeholder="HyroTrader Challenge" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField
              control={form.control}
              name="apiKey"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">API Key</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type={showApiKey ? "text" : "password"}
                        placeholder="Enter API key"
                        className="pr-10 font-mono text-sm"
                        {...field}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-0 top-0 h-full"
                        onClick={() => setShowApiKey(!showApiKey)}
                      >
                        {showApiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="apiSecret"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="text-xs">API Secret</FormLabel>
                  <FormControl>
                    <div className="relative">
                      <Input
                        type={showApiSecret ? "text" : "password"}
                        placeholder="Enter API secret"
                        className="pr-10 font-mono text-sm"
                        {...field}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="absolute right-0 top-0 h-full"
                        onClick={() => setShowApiSecret(!showApiSecret)}
                      >
                        {showApiSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>

          {/* Account Type Toggles */}
          <div className="flex items-center gap-6">
            <FormField
              control={form.control}
              name="demo"
              render={({ field }) => (
                <FormItem className="flex items-center gap-2">
                  <FormControl>
                    <Switch checked={field.value ?? false} onCheckedChange={field.onChange} />
                  </FormControl>
                  <FormLabel className="text-xs text-zinc-400 !mt-0">Demo Account</FormLabel>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="testnet"
              render={({ field }) => (
                <FormItem className="flex items-center gap-2">
                  <FormControl>
                    <Switch checked={field.value ?? false} onCheckedChange={field.onChange} />
                  </FormControl>
                  <FormLabel className="text-xs text-zinc-400 !mt-0">Testnet</FormLabel>
                </FormItem>
              )}
            />
          </div>

          {/* Challenge Configuration */}
          <div className="border-t border-zinc-800 pt-4 space-y-3">
            <h4 className="text-xs font-medium text-zinc-400 uppercase tracking-wider">Challenge Configuration</h4>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[10px] text-zinc-500 block mb-1">Challenge Type</label>
                <Select
                  value={form.watch("challengeType") || "2-step"}
                  onValueChange={handleChallengeTypeChange}
                >
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="2-step">2-Step Challenge</SelectItem>
                    <SelectItem value="1-step">1-Step Challenge</SelectItem>
                    <SelectItem value="funded">Funded Account</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <FormField
                control={form.control}
                name="dailyDrawdownLimit"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] text-zinc-500">Daily DD Limit %</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-9 font-mono text-xs" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="maxDrawdownLimit"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] text-zinc-500">Max DD Limit %</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-9 font-mono text-xs" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="profitTarget"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] text-zinc-500">Profit Target %</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-9 font-mono text-xs" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="maxRiskPerTrade"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] text-zinc-500">Max Risk/Trade %</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-9 font-mono text-xs" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="maxMarginPercent"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="text-[10px] text-zinc-500">Max Margin %</FormLabel>
                    <FormControl>
                      <Input type="number" step="0.01" className="h-9 font-mono text-xs" {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
            </div>
          </div>

          <Button type="submit" className="w-full" disabled={isLoading}>
            <Key className="mr-2 h-4 w-4" />
            {isLoading ? "Saving..." : "Save Credentials"}
          </Button>
        </form>
      </Form>
    </div>
  );
}
