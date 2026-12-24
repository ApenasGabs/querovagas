import { Router, type Request, type Response } from "express";
import { anonKey, targetBase } from "../config.ts";
import { isRequestTrusted } from "../trust.ts";

export const proxyRouter = Router();

// -------------------------------------------------------------
// 2. RAW PROXY ENDPOINT: ALL /v1/{*path} e /rest/v1/{*path}
// Redireciona chamadas diretas como /api/v1/rest/v1/... sem expor headers
// -------------------------------------------------------------
const rawProxyHandler = async (req: Request, res: Response): Promise<void> => {
  const qIndex = req.url.indexOf("?");
  const queryString = qIndex !== -1 ? req.url.slice(qIndex) : "";
  const pathWithoutQuery = qIndex !== -1 ? req.url.slice(0, qIndex) : req.url;
  const upstreamPath = pathWithoutQuery.replace(/^\/v1/, "");

  // Stealth: se for consulta direta a vagas via proxy upstream sem autorização, sanitiza a resposta
  const isProxyAuthorized = isRequestTrusted(req);

  if (upstreamPath.includes("/jobs") && !isProxyAuthorized) {
    if (req.method === "GET") {
      res.json([]);
      return;
    }
    res.status(404).json({ error: "Recurso não encontrado" });
    return;
  }

  const targetUrl = `${targetBase.replace(/\/$/, "")}${upstreamPath}${queryString}`;

  const forwardHeaders: Record<string, string> = {
    apikey: anonKey,
    authorization: `Bearer ${anonKey}`,
  };

  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (
      lower !== "host" &&
      lower !== "connection" &&
      lower !== "content-length" &&
      lower !== "apikey" &&
      lower !== "authorization" &&
      typeof v === "string"
    ) {
      forwardHeaders[k] = v;
    }
  }

  try {
    let bodyData: Buffer | undefined;
    if (!["GET", "HEAD"].includes(req.method)) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
      }
      if (chunks.length > 0) {
        bodyData = Buffer.concat(chunks);
      }
    }

    const upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body: bodyData ? new Uint8Array(bodyData) : undefined,
    });

    res.status(upstreamRes.status);

    upstreamRes.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      // Não repassar cabeçalhos de vendor, nem de compressão/comprimento desatualizados
      if (
        !lower.startsWith("sb-") &&
        !lower.startsWith("x-envoy-") &&
        lower !== "server" &&
        lower !== "set-cookie" &&
        lower !== "content-encoding" &&
        lower !== "content-length" &&
        lower !== "alt-svc" &&
        lower !== "content-location"
      ) {
        res.setHeader(k, v);
      }
    });

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader(
      "Access-Control-Expose-Headers",
      "Content-Range, Preference-Applied, Content-Type",
    );

    const buf = await upstreamRes.arrayBuffer();
    res.send(Buffer.from(buf));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Proxy request failed";
    res.status(502).json({ error: msg });
  }
};

proxyRouter.all("/v1/{*path}", rawProxyHandler);
proxyRouter.all("/rest/v1/{*path}", rawProxyHandler);
