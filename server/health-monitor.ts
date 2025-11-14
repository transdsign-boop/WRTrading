import { errorLogger } from "./error-logger";

interface HealthCheck {
  name: string;
  check: () => Promise<boolean>;
  interval: number; // milliseconds
  lastCheck: number;
  failures: number;
  maxFailures: number;
  onFailure?: () => void;
}

/**
 * Health monitoring system to track server and WebSocket health
 */
export class HealthMonitor {
  private checks: Map<string, HealthCheck> = new Map();
  private intervals: Map<string, NodeJS.Timeout> = new Map();
  private isRunning = false;

  /**
   * Register a health check
   */
  register(
    name: string,
    check: () => Promise<boolean>,
    options: {
      interval?: number;
      maxFailures?: number;
      onFailure?: () => void;
    } = {}
  ) {
    const healthCheck: HealthCheck = {
      name,
      check,
      interval: options.interval ?? 60000, // Default 1 minute
      lastCheck: 0,
      failures: 0,
      maxFailures: options.maxFailures ?? 3,
      onFailure: options.onFailure,
    };

    this.checks.set(name, healthCheck);

    if (this.isRunning) {
      this.startCheck(name, healthCheck);
    }

    console.log(`✅ Health check registered: ${name}`);
  }

  /**
   * Start monitoring
   */
  start() {
    if (this.isRunning) return;

    this.isRunning = true;
    console.log("🏥 Health monitor started");

    for (const [name, healthCheck] of this.checks) {
      this.startCheck(name, healthCheck);
    }
  }

  /**
   * Stop monitoring
   */
  stop() {
    if (!this.isRunning) return;

    this.isRunning = false;

    for (const interval of this.intervals.values()) {
      clearInterval(interval);
    }

    this.intervals.clear();
    console.log("🏥 Health monitor stopped");
  }

  /**
   * Start a specific health check
   */
  private startCheck(name: string, healthCheck: HealthCheck) {
    // Clear existing interval if any
    const existingInterval = this.intervals.get(name);
    if (existingInterval) {
      clearInterval(existingInterval);
    }

    // Run initial check
    this.runCheck(name, healthCheck);

    // Setup periodic check
    const interval = setInterval(() => {
      this.runCheck(name, healthCheck);
    }, healthCheck.interval);

    this.intervals.set(name, interval);
  }

  /**
   * Run a health check
   */
  private async runCheck(name: string, healthCheck: HealthCheck) {
    try {
      const isHealthy = await healthCheck.check();
      healthCheck.lastCheck = Date.now();

      if (isHealthy) {
        // Reset failure count on success
        if (healthCheck.failures > 0) {
          console.log(`✅ Health check recovered: ${name}`);
          healthCheck.failures = 0;
        }
      } else {
        healthCheck.failures++;
        console.warn(
          `⚠️  Health check failed: ${name} (${healthCheck.failures}/${healthCheck.maxFailures})`
        );

        errorLogger.logError(
          "HEALTH_CHECK",
          `Health check failed: ${name}`,
          `Failures: ${healthCheck.failures}/${healthCheck.maxFailures}`
        );

        if (healthCheck.failures >= healthCheck.maxFailures) {
          console.error(
            `❌ Health check exceeded max failures: ${name}`
          );

          errorLogger.logError(
            "HEALTH_CHECK_CRITICAL",
            `Health check critical: ${name}`,
            `Max failures reached: ${healthCheck.maxFailures}`
          );

          healthCheck.onFailure?.();
          // Reset failures after calling onFailure to avoid spam
          healthCheck.failures = 0;
        }
      }
    } catch (error: any) {
      console.error(`❌ Health check error: ${name}`, error);

      errorLogger.logError(
        "HEALTH_CHECK_ERROR",
        `Health check error: ${name}`,
        error.message
      );
    }
  }

  /**
   * Get current health status
   */
  getStatus() {
    const status: Record<string, any> = {};

    for (const [name, healthCheck] of this.checks) {
      status[name] = {
        lastCheck: new Date(healthCheck.lastCheck).toISOString(),
        failures: healthCheck.failures,
        maxFailures: healthCheck.maxFailures,
        healthy: healthCheck.failures === 0,
      };
    }

    return status;
  }

  /**
   * Unregister a health check
   */
  unregister(name: string) {
    const interval = this.intervals.get(name);
    if (interval) {
      clearInterval(interval);
      this.intervals.delete(name);
    }

    this.checks.delete(name);
    console.log(`Health check unregistered: ${name}`);
  }
}

// Export singleton instance
export const healthMonitor = new HealthMonitor();
