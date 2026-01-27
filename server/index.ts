import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { serveStatic, log } from "./vite";
import { errorLogger } from "./error-logger";
import { bybitMirrorManager } from "./trading/bybit-mirror-manager";

const app = express();

declare module 'http' {
  interface IncomingMessage {
    rawBody: unknown
  }
}
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);

  // Initialize Bybit mirror manager (multiple accounts)
  await bybitMirrorManager.initializeAll();

  // Global error handler middleware
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    // Log error to database
    errorLogger.logError(
      "EXPRESS_ERROR",
      `${req.method} ${req.path}: ${message}`,
      {
        stack: err.stack,
        status,
        body: req.body,
        query: req.query,
      }
    );

    res.status(status).json({ message });
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    // Dynamic string prevents esbuild from bundling vite-dev.ts in production
    const viteDev = "./vite-dev";
    const { setupVite } = await import(/* @vite-ignore */ viteDev);
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Global error handlers for uncaught errors
  process.on('uncaughtException', (error: Error) => {
    errorLogger.logError(
      "UNCAUGHT_EXCEPTION",
      error.message,
      {
        stack: error.stack,
        name: error.name,
      }
    );
    console.error('Uncaught Exception:', error);
    // Don't exit in production to keep the server running
  });

  process.on('unhandledRejection', (reason: any, promise: Promise<any>) => {
    errorLogger.logError(
      "UNHANDLED_REJECTION",
      reason?.message || String(reason),
      {
        stack: reason?.stack,
        reason: String(reason),
      }
    );
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  });

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`❌ Port ${port} is already in use. Please run: ./restart-server.sh`);
      errorLogger.logError("SERVER", `Port ${port} already in use - exiting gracefully`, error.message);
      process.exit(1);
    } else {
      console.error('❌ Server error:', error);
      errorLogger.logError("SERVER", "Server error", error.message);
      throw error;
    }
  });

  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`serving on port ${port}`);

    // Log startup time for debugging
    const startupTime = new Date().toISOString();
    console.log(`Server started at ${startupTime}`);
    errorLogger.logInfo("SERVER_START", `Server started on port ${port}`, startupTime);

    // Self-ping keep-alive to prevent Replit from sleeping the app
    // Pings every 4 minutes (Replit sleeps after 5 minutes of inactivity)
    const KEEP_ALIVE_INTERVAL = 4 * 60 * 1000; // 4 minutes
    setInterval(async () => {
      try {
        const response = await fetch(`http://localhost:${port}/api/ping`);
        if (response.ok) {
          console.log(`💓 Keep-alive ping at ${new Date().toISOString()}`);
        } else {
          console.error(`⚠️ Keep-alive ping failed: ${response.status}`);
        }
      } catch (error: any) {
        console.error(`❌ Keep-alive ping error:`, error.message);
      }
    }, KEEP_ALIVE_INTERVAL);

    console.log(`💓 Keep-alive enabled (ping every ${KEEP_ALIVE_INTERVAL / 60000} minutes)`);
  });
})();
