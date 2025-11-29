import { useState, useRef, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { Fingerprint } from "lucide-react";
import { AIChatbot } from "@/components/AIChatbot";

export default function Login() {
  const [pin, setPin] = useState<string[]>(["", "", "", ""]);
  const [error, setError] = useState(false);
  const [shake, setShake] = useState(false);
  const [biometricError, setBiometricError] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const { login, loginWithBiometric, isBiometricAvailable, isBiometricEnabled } = useAuth();

  const canUseBiometric = isBiometricAvailable && isBiometricEnabled;

  useEffect(() => {
    // Focus first input on mount
    inputRefs.current[0]?.focus();
  }, []);

  // Auto-trigger biometric on mount if available
  useEffect(() => {
    if (canUseBiometric) {
      // Small delay to let the UI render first
      const timer = setTimeout(() => {
        handleBiometricLogin();
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [canUseBiometric]);

  const handleChange = (index: number, value: string) => {
    // Only allow digits
    if (value && !/^\d$/.test(value)) return;

    const newPin = [...pin];
    newPin[index] = value;
    setPin(newPin);
    setError(false);
    setBiometricError(false);

    // Auto-focus next input
    if (value && index < 3) {
      inputRefs.current[index + 1]?.focus();
    }

    // Check if PIN is complete
    if (value && index === 3) {
      const fullPin = newPin.join("");
      if (fullPin.length === 4) {
        const success = login(fullPin);
        if (!success) {
          setError(true);
          setShake(true);
          setTimeout(() => {
            setShake(false);
            setPin(["", "", "", ""]);
            inputRefs.current[0]?.focus();
          }, 500);
        }
      }
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    // Handle backspace
    if (e.key === "Backspace" && !pin[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pastedData = e.clipboardData.getData("text").slice(0, 4);
    if (/^\d+$/.test(pastedData)) {
      const newPin = [...pin];
      for (let i = 0; i < pastedData.length && i < 4; i++) {
        newPin[i] = pastedData[i];
      }
      setPin(newPin);

      if (pastedData.length === 4) {
        const success = login(pastedData);
        if (!success) {
          setError(true);
          setShake(true);
          setTimeout(() => {
            setShake(false);
            setPin(["", "", "", ""]);
            inputRefs.current[0]?.focus();
          }, 500);
        }
      } else {
        inputRefs.current[Math.min(pastedData.length, 3)]?.focus();
      }
    }
  };

  const handleBiometricLogin = async () => {
    setBiometricError(false);
    setError(false);
    const success = await loginWithBiometric();
    if (!success) {
      setBiometricError(true);
      // Focus PIN input as fallback
      inputRefs.current[0]?.focus();
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center">
      {/* Logo/Title */}
      <div className="mb-16 text-center">
        <img src="/favicon.png" alt="Whiterok AI" className="w-16 h-16 mx-auto mb-4" />
        <h1 className="text-2xl font-light tracking-[0.3em] text-foreground mb-2">
          WHITEROK AI
        </h1>
        <div className="w-12 h-[1px] bg-zinc-700 mx-auto" />
      </div>

      {/* Biometric Button - shown if available and enabled */}
      {canUseBiometric && (
        <button
          onClick={handleBiometricLogin}
          className="mb-10 p-4 rounded-full border border-zinc-700 hover:border-zinc-500 transition-colors duration-200 group"
          title="Use fingerprint or Face ID"
        >
          <Fingerprint className="w-10 h-10 text-zinc-500 group-hover:text-foreground transition-colors duration-200" />
        </button>
      )}

      {/* PIN Input */}
      <div
        className={`flex gap-4 ${shake ? "animate-shake" : ""}`}
      >
        {pin.map((digit, index) => (
          <div
            key={index}
            className={`
              relative w-14 h-14 flex items-center justify-center
              border-b-2
              ${error ? "border-red-500" : digit ? "border-foreground" : "border-zinc-700"}
              transition-colors duration-200
            `}
          >
            <input
              ref={(el) => (inputRefs.current[index] = el)}
              type="text"
              inputMode="numeric"
              maxLength={1}
              value={digit}
              onChange={(e) => handleChange(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
              onPaste={handlePaste}
              className="w-full h-full bg-transparent text-center text-2xl font-light focus:outline-none text-transparent caret-transparent"
              autoComplete="off"
              style={{ caretColor: 'transparent' }}
            />
            {digit && (
              <div className="absolute w-3 h-3 rounded-full bg-foreground pointer-events-none" />
            )}
          </div>
        ))}
      </div>

      {/* Error Message */}
      <div className="h-8 mt-8">
        {error && (
          <p className="text-sm text-zinc-500 tracking-wide animate-fadeIn">
            Invalid PIN
          </p>
        )}
        {biometricError && !error && (
          <p className="text-sm text-zinc-500 tracking-wide animate-fadeIn">
            Biometric failed - use PIN
          </p>
        )}
      </div>

      {/* Hint */}
      <p className="text-xs text-zinc-600 tracking-wider mt-8">
        {canUseBiometric ? "Use biometrics or enter PIN" : "Enter your 4-digit PIN"}
      </p>

      {/* Chatbot */}
      <AIChatbot />

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          10%, 30%, 50%, 70%, 90% { transform: translateX(-4px); }
          20%, 40%, 60%, 80% { transform: translateX(4px); }
        }
        .animate-shake {
          animation: shake 0.5s ease-in-out;
        }
        .animate-fadeIn {
          animation: fadeIn 0.3s ease-out;
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
      `}</style>
    </div>
  );
}
