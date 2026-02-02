/**
 * Centralized error logger for trading system
 * Captures all errors with timestamps for review and persists to database
 */

import { storage } from "./storage";
import type { ErrorLog as DbErrorLog } from "@shared/schema";

interface ErrorLog {
  id: string;
  timestamp: Date;
  level: "ERROR" | "WARNING" | "INFO";
  category: string;
  message: string;
  details?: string | null;
  symbol?: string | null;
  positionId?: string | null;
  credentialId?: string | null;
}

class ErrorLogger {
  private logs: ErrorLog[] = [];
  private maxLogs = 100; // Keep last 100 logs in memory for quick access

  /**
   * Log an error
   */
  logError(category: string, message: string, details?: any, symbol?: string, positionId?: string, credentialId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "ERROR",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
      credentialId,
    };

    // Add to in-memory logs
    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs.pop();
    }

    // Persist to database (async, don't wait)
    this.persistToDatabase(log).catch(err => {
      console.error("Failed to persist error log to database:", err);
    });

    // Also log to console with formatting
    const credPrefix = credentialId ? `[${credentialId.substring(0, 8)}] ` : "";
    console.error(`❌ ${credPrefix}[${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
    if (details) {
      console.error("   Details:", details);
    }
  }

  /**
   * Log a warning
   */
  logWarning(category: string, message: string, details?: any, symbol?: string, positionId?: string, credentialId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "WARNING",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
      credentialId,
    };

    // Add to in-memory logs
    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs.pop();
    }

    // Persist to database (async, don't wait)
    this.persistToDatabase(log).catch(err => {
      console.error("Failed to persist warning log to database:", err);
    });

    const credPrefix = credentialId ? `[${credentialId.substring(0, 8)}] ` : "";
    console.warn(`⚠️  ${credPrefix}[${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
    if (details) {
      console.warn("   Details:", details);
    }
  }

  /**
   * Log informational message
   */
  logInfo(category: string, message: string, details?: any, symbol?: string, positionId?: string, credentialId?: string): void {
    const log: ErrorLog = {
      id: this.generateId(),
      timestamp: new Date(),
      level: "INFO",
      category,
      message,
      details: details ? (typeof details === "string" ? details : JSON.stringify(details, null, 2)) : undefined,
      symbol,
      positionId,
      credentialId,
    };

    // Add to in-memory logs
    this.logs.unshift(log);
    if (this.logs.length > this.maxLogs) {
      this.logs.pop();
    }

    // Persist to database (async, don't wait)
    this.persistToDatabase(log).catch(err => {
      console.error("Failed to persist info log to database:", err);
    });

    const credPrefix = credentialId ? `[${credentialId.substring(0, 8)}] ` : "";
    console.log(`ℹ️  ${credPrefix}[${log.category}] ${log.message}${symbol ? ` (${symbol})` : ""}`);
  }

  /**
   * Get all logs from database
   */
  async getLogs(filter?: {
    level?: ErrorLog["level"];
    category?: string;
    symbol?: string;
    limit?: number;
    since?: Date;
  }): Promise<DbErrorLog[]> {
    return await storage.getErrorLogs(filter);
  }

  /**
   * Get logs count by level from database
   */
  async getLogsCounts(): Promise<{ errors: number; warnings: number; info: number; total: number }> {
    return await storage.getErrorLogsCounts();
  }

  /**
   * Clear all logs from database and memory
   */
  async clearLogs(): Promise<void> {
    this.logs = [];
    await storage.clearErrorLogs();
    console.log("🧹 Error logs cleared");
  }

  /**
   * Persist log to database
   */
  private async persistToDatabase(log: ErrorLog): Promise<void> {
    await storage.createErrorLog({
      level: log.level,
      category: log.category,
      message: log.message,
      details: log.details,
      symbol: log.symbol,
      positionId: log.positionId,
      credentialId: log.credentialId,
    });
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
