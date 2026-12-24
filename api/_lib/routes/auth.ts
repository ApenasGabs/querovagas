import { Router, type Request, type Response } from "express";
import {
  DEV_AUDIT_TOKEN,
  checkDeveloperReputation,
  generateTrustToken,
  githubApiHeaders,
  readTrustToken,
  serverGithubToken,
  verifyTrustToken,
} from "../trust.ts";

export const authRouter = Router();

// -------------------------------------------------------------
// 1.05 AUTENTICAÇÃO VIA SESSÃO DO UTTERANCES E REPUTAÇÃO TÉCNICA
// -------------------------------------------------------------
authRouter.post("/auth/verify-trust", async (req: Request, res: Response) => {
  try {
    const { username: rawUsername, utterancesSession } = req.body || {};
    let candidateUsername =
      typeof rawUsername === "string" ? rawUsername.trim().replace(/^@+/, "") : "";
    let customAccessToken: string | undefined;
    let avatarUrl: string | undefined;
    let name: string | undefined;
    let candidateId: number | string | undefined;

    // Se recebeu a sessão do Utterances, troca pelo token OAuth do GitHub e obtém o usuário logado
    if (typeof utterancesSession === "string" && utterancesSession.trim()) {
      try {
        const tokenRes = await fetch("https://api.utteranc.es/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: "https://utteranc.es",
            Referer: "https://utteranc.es/",
          },
          body: JSON.stringify(utterancesSession.trim()),
        });

        if (tokenRes.ok) {
          const tokenData = (await tokenRes.json()) as unknown;
          if (typeof tokenData === "string" && tokenData.trim()) {
            customAccessToken = tokenData.trim();
            const userRes = await fetch("https://api.github.com/user", {
              headers: githubApiHeaders(customAccessToken),
            });

            if (userRes.ok) {
              const userData = (await userRes.json()) as {
                id?: number;
                login?: string;
                name?: string;
                avatar_url?: string;
              };
              if (userData.login) {
                candidateUsername = userData.login;
                name = userData.name || userData.login;
                avatarUrl = userData.avatar_url;
                candidateId = userData.id;
              }
            }
          }
        }
      } catch (err) {
        console.warn("[UtterancesAuth] Falha ao validar sessão do Utterances:", err);
      }
    }

    if (!candidateUsername) {
      res.status(400).json({ error: "Sessão do Utterances inválida ou usuário não identificado" });
      return;
    }

    // Se ainda não temos os metadados do perfil (ex: chamada direta por username), busca na API pública do GitHub
    if (!name && !avatarUrl) {
      try {
        const ghRes = await fetch(
          `https://api.github.com/users/${encodeURIComponent(candidateUsername)}`,
          { headers: githubApiHeaders(DEV_AUDIT_TOKEN || undefined) },
        );
        if (ghRes.ok) {
          const ghData = (await ghRes.json()) as {
            id?: number;
            avatar_url?: string;
            name?: string;
            login?: string;
          };
          avatarUrl = ghData.avatar_url;
          name = ghData.name || ghData.login || candidateUsername;
          candidateId = candidateId || ghData.id;
          if (ghData.login) {
            candidateUsername = ghData.login;
          }
        }
      } catch {
        // Ignora falhas de rede na busca complementar do perfil
      }
    }

    const isVerified = await checkDeveloperReputation(candidateUsername, customAccessToken, candidateId);

    if (isVerified) {
      const trustToken = generateTrustToken(candidateUsername);
      res.json({
        ok: true,
        isVerified: true,
        trustToken,
        username: candidateUsername,
        user: {
          username: candidateUsername,
          name: name || candidateUsername,
          avatarUrl,
        },
      });
      return;
    }

    res.json({
      ok: true,
      isVerified: false,
      username: candidateUsername,
      user: {
        username: candidateUsername,
        name: name || candidateUsername,
        avatarUrl,
      },
      message: "Perfil identificado via Utterances.",
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao validar perfil";
    res.status(500).json({ error: msg });
  }
});

authRouter.get("/auth/session", async (req: Request, res: Response) => {
  const { valid, username } = verifyTrustToken(readTrustToken(req));

  if (!valid || !username) {
    res.json({
      isVerified: false,
      username: null,
      user: null,
    });
    return;
  }

  let resolvedUsername = username;
  let name = username;
  let avatarUrl: string | undefined;

  try {
    const ghRes = await fetch(
      `https://api.github.com/users/${encodeURIComponent(username)}`,
      { headers: githubApiHeaders(serverGithubToken()) },
    );
    if (ghRes.ok) {
      const ghData = (await ghRes.json()) as {
        login?: string;
        name?: string;
        avatar_url?: string;
      };
      resolvedUsername = ghData.login || username;
      name = ghData.name || resolvedUsername;
      avatarUrl = ghData.avatar_url;
    }
  } catch {
    // Fallback para username extraído do token assinado
  }

  res.json({
    isVerified: true,
    username: resolvedUsername,
    user: {
      username: resolvedUsername,
      name,
      avatarUrl,
    },
  });
});
