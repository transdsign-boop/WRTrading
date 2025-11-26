import { createContext, useContext, useState, useEffect, ReactNode } from "react";

const DEFAULT_PIN = "2233";
const PIN_STORAGE_KEY = "whiterok_pin";
const AUTH_STORAGE_KEY = "whiterok_authenticated";
const BIOMETRIC_ENABLED_KEY = "whiterok_biometric_enabled";
const BIOMETRIC_CREDENTIAL_KEY = "whiterok_biometric_credential";

interface AuthContextType {
  isAuthenticated: boolean;
  login: (pin: string) => boolean;
  loginWithBiometric: () => Promise<boolean>;
  logout: () => void;
  changePin: (currentPin: string, newPin: string) => { success: boolean; error?: string };
  isBiometricAvailable: boolean;
  isBiometricEnabled: boolean;
  setupBiometric: () => Promise<{ success: boolean; error?: string }>;
  disableBiometric: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Check if WebAuthn is available
const checkBiometricAvailable = async (): Promise<boolean> => {
  if (!window.PublicKeyCredential) {
    return false;
  }

  try {
    // Check if platform authenticator is available (fingerprint, face ID, etc.)
    const available = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return available;
  } catch {
    return false;
  }
};

// Generate a random challenge
const generateChallenge = (): Uint8Array => {
  const challenge = new Uint8Array(32);
  crypto.getRandomValues(challenge);
  return challenge;
};

// Convert ArrayBuffer to base64
const arrayBufferToBase64 = (buffer: ArrayBuffer): string => {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

// Convert base64 to ArrayBuffer
const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return sessionStorage.getItem(AUTH_STORAGE_KEY) === "true";
  });
  const [isBiometricAvailable, setIsBiometricAvailable] = useState(false);
  const [isBiometricEnabled, setIsBiometricEnabled] = useState(() => {
    return localStorage.getItem(BIOMETRIC_ENABLED_KEY) === "true";
  });

  // Check biometric availability on mount
  useEffect(() => {
    checkBiometricAvailable().then(setIsBiometricAvailable);
  }, []);

  // Initialize PIN if not set
  useEffect(() => {
    const storedPin = localStorage.getItem(PIN_STORAGE_KEY);
    if (!storedPin) {
      localStorage.setItem(PIN_STORAGE_KEY, DEFAULT_PIN);
    }
  }, []);

  const login = (pin: string): boolean => {
    const storedPin = localStorage.getItem(PIN_STORAGE_KEY) || DEFAULT_PIN;
    if (pin === storedPin) {
      setIsAuthenticated(true);
      sessionStorage.setItem(AUTH_STORAGE_KEY, "true");
      return true;
    }
    return false;
  };

  const loginWithBiometric = async (): Promise<boolean> => {
    if (!isBiometricEnabled || !isBiometricAvailable) {
      return false;
    }

    const credentialId = localStorage.getItem(BIOMETRIC_CREDENTIAL_KEY);
    if (!credentialId) {
      return false;
    }

    try {
      const challenge = generateChallenge();

      const credential = await navigator.credentials.get({
        publicKey: {
          challenge,
          allowCredentials: [{
            id: base64ToArrayBuffer(credentialId),
            type: 'public-key',
            transports: ['internal', 'hybrid'], // Added hybrid for better compatibility
          }],
          userVerification: 'preferred', // Changed to preferred
          timeout: 120000, // Increased timeout
        },
      }) as PublicKeyCredential | null;

      if (credential) {
        setIsAuthenticated(true);
        sessionStorage.setItem(AUTH_STORAGE_KEY, "true");
        return true;
      }
      return false;
    } catch (error) {
      console.error('Biometric authentication failed:', error);
      return false;
    }
  };

  const logout = () => {
    setIsAuthenticated(false);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
  };

  const changePin = (currentPin: string, newPin: string): { success: boolean; error?: string } => {
    const storedPin = localStorage.getItem(PIN_STORAGE_KEY) || DEFAULT_PIN;

    if (currentPin !== storedPin) {
      return { success: false, error: "Current PIN is incorrect" };
    }

    if (newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
      return { success: false, error: "New PIN must be 4 digits" };
    }

    localStorage.setItem(PIN_STORAGE_KEY, newPin);
    return { success: true };
  };

  const setupBiometric = async (): Promise<{ success: boolean; error?: string }> => {
    if (!isBiometricAvailable) {
      return { success: false, error: "Biometric authentication is not available on this device" };
    }

    // Check if we're in a secure context
    if (!window.isSecureContext) {
      return { success: false, error: "Biometric requires HTTPS. Please access via HTTPS." };
    }

    try {
      const challenge = generateChallenge();
      const userId = new Uint8Array(16);
      crypto.getRandomValues(userId);

      // For Replit and other platforms, we need to be careful with the RP ID
      // Using undefined lets the browser use the current origin
      const rpId = window.location.hostname === 'localhost'
        ? 'localhost'
        : undefined; // Let browser determine for hosted environments

      const publicKeyOptions: PublicKeyCredentialCreationOptions = {
        challenge,
        rp: {
          name: "Whiterok AI",
          ...(rpId && { id: rpId }),
        },
        user: {
          id: userId,
          name: "whiterok-user",
          displayName: "Whiterok User",
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },   // ES256
          { alg: -257, type: 'public-key' }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'preferred', // Changed from 'required' to be more permissive
          residentKey: 'discouraged', // Changed to discouraged for better compatibility
        },
        timeout: 120000, // Increased timeout
        attestation: 'none',
      };

      const credential = await navigator.credentials.create({
        publicKey: publicKeyOptions,
      }) as PublicKeyCredential | null;

      if (credential) {
        const credentialId = arrayBufferToBase64(credential.rawId);
        localStorage.setItem(BIOMETRIC_CREDENTIAL_KEY, credentialId);
        localStorage.setItem(BIOMETRIC_ENABLED_KEY, "true");
        setIsBiometricEnabled(true);
        return { success: true };
      }

      return { success: false, error: "Failed to create biometric credential" };
    } catch (error: any) {
      console.error('Biometric setup failed:', error);
      if (error.name === 'NotAllowedError') {
        return { success: false, error: "Biometric was cancelled. Make sure to allow when prompted." };
      }
      if (error.name === 'SecurityError') {
        return { success: false, error: "Security error - try accessing via HTTPS" };
      }
      if (error.name === 'NotSupportedError') {
        return { success: false, error: "Biometric not supported on this device/browser" };
      }
      return { success: false, error: error.message || "Failed to setup biometric authentication" };
    }
  };

  const disableBiometric = () => {
    localStorage.removeItem(BIOMETRIC_CREDENTIAL_KEY);
    localStorage.removeItem(BIOMETRIC_ENABLED_KEY);
    setIsBiometricEnabled(false);
  };

  return (
    <AuthContext.Provider value={{
      isAuthenticated,
      login,
      loginWithBiometric,
      logout,
      changePin,
      isBiometricAvailable,
      isBiometricEnabled,
      setupBiometric,
      disableBiometric,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
