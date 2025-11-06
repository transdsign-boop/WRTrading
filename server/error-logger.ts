/**
 * Centralized error logger for trading system
 * Captures all errors with timestamps for review
 */

interface ErrorLog {
  id: string;
  timestamp: Date;
  level: "ERROR" | "WARNING" | "INFO";
  category: string;
  message: string;
  details?: string;
  symbol?: string;
  positionId?: string;
}

class ErrorLogger {
  private logs: ErrorLog[] = [];
  private maxLogs = 1000; // Keep last 1000 logs in memory

  /**
   * Log an error
   */
  logError(category: string, message: string, details?: any, symbol?: string, positionId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "ERROR",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
    };

    this.logs.unshift(log); // Add to beginning
    if (this.logs.length > this.maxLogs) {
      this.logs.pop(); // Remove oldest
    }

    // Also log to console with formatting
    console.error(`❌ [${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
    if (details) {
      console.error("   Details:", details);
    }
  }

  /**
   * Log a warning
   */
  logWarning(category: string, message: string, details?: any, symbol?: string, positionId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "WARNING",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
    };

    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs.pop();
    }

    console.warn(`⚠️  [${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
    if (details) {
      console.warn("   Details:", details);
    }
  }

  /**
   * Log informational message
   */
  logInfo(category: string, message: string, details?: any, symbol?: string, positionId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "INFO",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
    };

    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs.pop();
    }

    console.log(`ℹ️  [${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
  }

  /**
   * Get all logs
   */
  getLogs(filter?: {
    level?: ErrorLog["level"];
    category?: string;
    symbol?: string;
    limit?: number;
    since?: Date;
  }): ErrorLog[] {
    let filtered = this.logs;

    if (filter) {
      if (filter.level) {
        filtered = filtered.filter(log => log.level === filter.level);
      }
      if (filter.category) {
        filtered = filtered.filter(log => log.category === filter.category);
      }
      if (filter.symbol) {
        filtered = filtered.filter(log => log.symbol === filter.symbol);
      }
      if (filter.since) {
        const sinceDate = filter.since;
        filtered = filtered.filter(log => log.timestamp >= sinceDate);
      }
      if (filter.limit) {
        filtered = filtered.slice(0, filter.limit);
      }
    }

    return filtered;
  }

  /**
   * Get logs count by level
   */
  getLogsCounts(): { errors: number; warnings: number; info: number; total: number } {
    return {
      errors: this.logs.filter(l => l.level === "ERROR").length,
      warnings: this.logs.filter(l => l.level === "WARNING").length,
      info: this.logs.filter(l => l.level === "INFO").length,
      total: this.logs.length,
    };
  }

  /**
   * Clear all logs
   */
  clearLogs(): void {
    this.logs = [];
    console.log("🧹 Error logs cleared");
  }

  /**
   * Generate unique ID
   */
  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
  }
}

export const errorLogger = new ErrorLogger();
export type { ErrorLog };
