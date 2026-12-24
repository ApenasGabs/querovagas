import type { NextFunction, Request, Response } from "express";

// CORS & Preflight handling
export const corsMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, apikey, Prefer, Range, x-client-info, x-trust-token, x-llm-api-key",
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Content-Range, Preference-Applied, Content-Type",
  );

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }

  next();
};

// URL & Path Normalizer (handles Vercel rewrite ?path=... and direct calls without double-encoding)
export const normalizeApiPath = (req: Request, _res: Response, next: NextFunction): void => {
  const qIndex = req.url.indexOf("?");
  let pathPart = qIndex !== -1 ? req.url.slice(0, qIndex) : req.url;
  let queryString = qIndex !== -1 ? req.url.slice(qIndex) : "";

  if (qIndex !== -1) {
    const rawQs = req.url.slice(qIndex + 1);
    const pathMatch = rawQs.match(/(?:^|&)path=([^&]+)/);
    if (pathMatch) {
      pathPart = decodeURIComponent(pathMatch[1]);
      const remaining = rawQs
        .split("&")
        .filter((p) => !p.startsWith("path=") && !p.startsWith("path%3D"));
      queryString = remaining.length > 0 ? `?${remaining.join("&")}` : "";
    }
  }

  if (pathPart === "/api" || pathPart.startsWith("/api/")) {
    pathPart = pathPart.replace(/^\/api\/?/, "/");
  }

  if (pathPart === "" || pathPart === "/index") {
    pathPart = "/";
  }

  req.url = `${pathPart}${queryString}`;
  next();
};
