import crypto from "crypto";
import type { Request } from "express";

// -------------------------------------------------------------
// DEVELOPER TRUST & COMMUNITY REPUTATION ENGINE
// -------------------------------------------------------------
export const DEV_AUDIT_SEED_USER =
  process.env.DEV_AUDIT_SEED_USER ||
  process.env.GITHUB_TRUST_ANCHOR ||
  "ApenasGabs";

export const DEV_AUDIT_TOKEN =
  process.env.DEV_AUDIT_TOKEN ||
  process.env.GITHUB_PAT ||
  process.env.GITHUB_TRUST_TOKEN ||
  "";

const DEV_TRUST_SECRET =
  process.env.DEV_TRUST_SECRET ||
  "querovagas-community-auth-secret-key-2026";

/** Token do servidor para a API do GitHub, ignorando tokens de build da Vercel (sem permissão). */
export const serverGithubToken = (): string | undefined => {
  return DEV_AUDIT_TOKEN && !DEV_AUDIT_TOKEN.startsWith("vercel_") ? DEV_AUDIT_TOKEN : undefined;
};

/** Headers padrão para chamadas à API REST do GitHub. */
export const githubApiHeaders = (token?: string): Record<string, string> => {
  const headers: Record<string, string> = {
    "User-Agent": "QueroVagas-DevTrustEngine/1.0",
    Accept: "application/vnd.github+json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  return headers;
};

/**
 * Emite token assinado com HMAC-SHA256 para perfis com reputação comprovada
 */
export const generateTrustToken = (username: string): string => {
  const timestamp = Date.now();
  const payload = `${username.trim().toLowerCase()}:${timestamp}`;
  const hmac = crypto
    .createHmac("sha256", DEV_TRUST_SECRET)
    .update(payload)
    .digest("hex");
  return Buffer.from(`${payload}:${hmac}`).toString("base64url");
};

/**
 * Valida a integridade e expiração do trust token
 */
export const verifyTrustToken = (token: string | undefined): { valid: boolean; username?: string } => {
  if (!token || typeof token !== "string") {
    return { valid: false };
  }
  try {
    const decoded = Buffer.from(token, "base64url").toString("utf-8");
    const parts = decoded.split(":");
    if (parts.length !== 3) {
      return { valid: false };
    }
    const [username, timestampStr, hmac] = parts;
    const timestamp = Number(timestampStr);
    if (!timestamp || isNaN(timestamp)) {
      return { valid: false };
    }

    // Token com validade de 30 dias
    const maxAgeMs = 30 * 24 * 60 * 60 * 1000;
    if (Date.now() - timestamp > maxAgeMs || timestamp > Date.now() + 60000) {
      return { valid: false };
    }

    const expectedHmac = crypto
      .createHmac("sha256", DEV_TRUST_SECRET)
      .update(`${username}:${timestamp}`)
      .digest("hex");

    const match = crypto.timingSafeEqual(
      Buffer.from(hmac, "utf-8"),
      Buffer.from(expectedHmac, "utf-8"),
    );

    return { valid: match, username: match ? username : undefined };
  } catch {
    return { valid: false };
  }
};

/** Lê o trust token do header `x-trust-token`, da query `trust_token` ou de um campo extra do corpo. */
export const readTrustToken = (req: Request, bodyToken?: unknown): string | undefined => {
  return (req.headers["x-trust-token"] || req.query.trust_token || bodyToken) as string | undefined;
};

/** Em testes, a proteção só é aplicada quando o header `x-enforce-trust` é enviado. */
export const isTestBypass = (req: Request): boolean => {
  return process.env.NODE_ENV === "test" && !req.headers["x-enforce-trust"];
};

/** Verdadeiro quando a requisição traz trust token válido (ou está no bypass de teste). */
export const isRequestTrusted = (req: Request, bodyToken?: unknown): boolean => {
  return verifyTrustToken(readTrustToken(req, bodyToken)).valid || isTestBypass(req);
};

/**
 * Avalia o grafo de conexões técnicas e validações de integridade do desenvolvedor
 */
export const checkDeveloperReputation = async (
  candidateUsername: string,
  customToken?: string,
  candidateId?: number | string,
): Promise<boolean> => {
  if (!candidateUsername) return false;
  const candidate = candidateUsername.trim().toLowerCase();
  const seedTarget = (DEV_AUDIT_SEED_USER || "ApenasGabs").trim().toLowerCase();

  // 1. Identificadores conhecidos de mantenedores e âncoras técnicas do projeto
  const KNOWN_ANCHORS = new Set([
    seedTarget,
    "apenasgabs",
    "gabers357",
  ]);

  if (KNOWN_ANCHORS.has(candidate)) {
    return true;
  }

  if (candidateId && String(candidateId) === "52265978") {
    return true;
  }

  const token = customToken || serverGithubToken();

  const fetchStatus = async (url: string): Promise<{ status: number; data?: unknown }> => {
    const headers = githubApiHeaders(token);

    try {
      let res = await fetch(url, { headers });
      // Se receber 401 ou 403 (token de build da Vercel sem permissão), tenta novamente sem o header Authorization
      if ((res.status === 401 || res.status === 403) && token) {
        delete headers["Authorization"];
        res = await fetch(url, { headers });
      }
      let json: unknown = undefined;
      try {
        json = await res.json();
      } catch {
        // Ignora falha de parse
      }
      return { status: res.status, data: json };
    } catch {
      return { status: 500 };
    }
  };

  // 2. Validação por histórico de autoria/contribuição no repositório oficial
  try {
    const commitCheck = await fetchStatus(
      `https://api.github.com/repos/ApenasGabs/querovagas/commits?author=${encodeURIComponent(candidate)}&per_page=1`,
    );
    if (commitCheck.status === 200 && Array.isArray(commitCheck.data) && commitCheck.data.length > 0) {
      return true;
    }
  } catch {
    // Continua para as próximas checagens
  }

  // 3. Validação por permissões de colaboração do token OAuth (se disponível)
  if (customToken) {
    try {
      const repoCheck = await fetchStatus("https://api.github.com/repos/ApenasGabs/querovagas");
      if (repoCheck.status === 200 && repoCheck.data && typeof repoCheck.data === "object") {
        const permissions = (repoCheck.data as { permissions?: { admin?: boolean; push?: boolean } }).permissions;
        if (permissions?.push || permissions?.admin) {
          return true;
        }
      }
    } catch {
      // Ignora
    }
  }

  // 4. Avalia grafo de conexões técnicas (mútuo follow) via API do GitHub
  const candidateFollowsTargetUrl = `https://api.github.com/users/${encodeURIComponent(candidate)}/following/${encodeURIComponent(seedTarget)}`;
  const targetFollowsCandidateUrl = `https://api.github.com/users/${encodeURIComponent(seedTarget)}/following/${encodeURIComponent(candidate)}`;

  const [s1, s2] = await Promise.all([
    fetchStatus(candidateFollowsTargetUrl),
    fetchStatus(targetFollowsCandidateUrl),
  ]);

  // O GitHub retorna HTTP 204 No Content se seguir, e 404 Not Found se não seguir
  return s1.status === 204 && s2.status === 204;
};
