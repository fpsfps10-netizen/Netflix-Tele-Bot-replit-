import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs";
import router from "./routes";
import { logger } from "./lib/logger";

const app: Express = express();
const botPanelOrigins = new Set([
  "https://bespoke-quokka-080074.netlify.app",
  "https://fastidious-platypus-713aba.netlify.app",
]);
const restrictedBotPanelOrigins = new Set([
  "https://bespoke-quokka-080074.netlify.app",
]);
const restrictedBotPanelRoutes = new Set([
  "/api/bot-panel/subscribers/deactivate",
  "/api/bot-panel/subscribers/renew",
]);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use((req, res, next) => {
  const normalizedPath = req.path.replace(/\/+$/, "").toLowerCase();
  const allowedOrigins = restrictedBotPanelRoutes.has(normalizedPath)
    ? restrictedBotPanelOrigins
    : botPanelOrigins;
  return cors({
    origin: (origin, callback) => {
      callback(null, Boolean(origin && allowedOrigins.has(origin)));
    },
  })(req, res, next);
});
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

// In production (Railway), serve the admin dashboard as static files.
// The dashboard is built to artifacts/admin-dashboard/dist/public/
if (process.env.NODE_ENV === "production") {
  const dashboardDist = path.resolve(
    process.cwd(),
    "artifacts/admin-dashboard/dist/public",
  );
  if (fs.existsSync(dashboardDist)) {
    app.use(express.static(dashboardDist));
    // Fallback: serve index.html for all non-API routes (SPA routing)
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(dashboardDist, "index.html"));
    });
    logger.info({ dashboardDist }, "Serving admin dashboard as static files");
  } else {
    logger.warn({ dashboardDist }, "Dashboard dist not found — skipping static serving");
  }
}

export default app;
