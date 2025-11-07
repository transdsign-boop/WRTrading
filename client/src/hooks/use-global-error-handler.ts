import { useEffect } from "react";

/**
 * Global error handler that reports client-side errors to the backend
 */
export function useGlobalErrorHandler() {
  useEffect(() => {
    // Report error to backend
    const reportError = async (
      category: string,
      message: string,
      details?: any
    ) => {
      try {
        await fetch("/api/client-error", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            category,
            message,
            details:
              typeof details === "string"
                ? details
                : JSON.stringify(details, null, 2),
            userAgent: navigator.userAgent,
            url: window.location.href,
          }),
        });
      } catch (err) {
        // Silently fail if error reporting fails
        console.error("Failed to report error to backend:", err);
      }
    };

    // Handle uncaught JavaScript errors
    const handleError = (
      event: ErrorEvent | string,
      source?: string,
      lineno?: number,
      colno?: number,
      error?: Error
    ) => {
      if (typeof event === "string") {
        reportError("CLIENT_ERROR", event, {
          source,
          lineno,
          colno,
          stack: error?.stack,
        });
      } else {
        reportError("CLIENT_ERROR", event.message, {
          filename: event.filename,
          lineno: event.lineno,
          colno: event.colno,
          stack: event.error?.stack,
        });
      }
    };

    // Handle unhandled promise rejections
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      reportError(
        "CLIENT_UNHANDLED_REJECTION",
        reason?.message || String(reason),
        {
          stack: reason?.stack,
          reason: String(reason),
        }
      );
    };

    // Add event listeners
    window.addEventListener("error", handleError as any);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    // Cleanup
    return () => {
      window.removeEventListener("error", handleError as any);
      window.removeEventListener(
        "unhandledrejection",
        handleUnhandledRejection
      );
    };
  }, []);
}
