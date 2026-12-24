// @vitest-environment node
import type { NextFunction, Request, Response } from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initialMonitoredCompanies } from "../../shared/data/monitoredCompanies";
import { readCatalog } from "../../api/_lib/companies/catalog";
import { normalizeApiPath } from "../../api/_lib/http/middleware";
import { mapJobRow } from "../../api/_lib/jobs/mapJobRow";
import {
  generateTrustToken,
  githubApiHeaders,
  isRequestTrusted,
  readTrustToken,
  verifyTrustToken,
} from "../../api/_lib/trust";

const fakeReq = (init: { url?: string; headers?: Record<string, string>; query?: Record<string, string> }) =>
  ({ url: init.url ?? "/", headers: init.headers ?? {}, query: init.query ?? {} }) as unknown as Request;

describe("mapJobRow", () => {
  it("converte snake_case do banco para o contrato camelCase da API", () => {
    const job = mapJobRow({
      id: "j1",
      title: "Dev React",
      company: "ACME",
      location: "Remoto",
      work_model: "REMOTO",
      salary: "R$ 10k",
      contract_type: "PJ",
      seniority_level: "PLENO",
      url: "https://acme.dev/j1",
      source: "GUPY",
      stack: ["React"],
      scraped_at: "2026-12-01T00:00:00.000Z",
      description: "desc",
      is_tech: true,
    });
    expect(job).toEqual({
      id: "j1",
      title: "Dev React",
      company: "ACME",
      location: "Remoto",
      workModel: "REMOTO",
      salary: "R$ 10k",
      contractType: "PJ",
      seniorityLevel: "PLENO",
      url: "https://acme.dev/j1",
      source: "GUPY",
      stack: ["React"],
      scrapedAt: "2026-12-01T00:00:00.000Z",
      description: "desc",
      isTech: true,
    });
  });

  it("aplica os valores padrão quando campos opcionais estão ausentes", () => {
    const job = mapJobRow({ id: "j2", stack: "não-array" });
    expect(job.workModel).toBe("NAO_INFORMADO");
    expect(job.contractType).toBe("CLT");
    expect(job.seniorityLevel).toBe("NAO_INFORMADO");
    expect(job.stack).toEqual([]);
    expect(job.salary).toBeUndefined();
    expect(job.description).toBeUndefined();
    expect(job.isTech).toBe(true);
    expect(typeof job.scrapedAt).toBe("string");
  });
});

describe("trust helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("lê o token do header, depois da query e por último do corpo", () => {
    expect(readTrustToken(fakeReq({ headers: { "x-trust-token": "h" }, query: { trust_token: "q" } }), "b")).toBe("h");
    expect(readTrustToken(fakeReq({ query: { trust_token: "q" } }), "b")).toBe("q");
    expect(readTrustToken(fakeReq({}), "b")).toBe("b");
    expect(readTrustToken(fakeReq({}))).toBeUndefined();
  });

  it("aceita token assinado válido e rejeita token adulterado quando a proteção é exigida", () => {
    const token = generateTrustToken("Alguem");
    expect(verifyTrustToken(token)).toEqual({ valid: true, username: "alguem" });

    const enforce = { "x-enforce-trust": "1" };
    expect(isRequestTrusted(fakeReq({ headers: { ...enforce, "x-trust-token": token } }))).toBe(true);
    expect(isRequestTrusted(fakeReq({ headers: { ...enforce, "x-trust-token": `${token}x` } }))).toBe(false);
    expect(isRequestTrusted(fakeReq({ headers: enforce }))).toBe(false);
  });

  it("libera requisições sem token em ambiente de teste quando x-enforce-trust não é enviado", () => {
    expect(isRequestTrusted(fakeReq({}))).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    expect(isRequestTrusted(fakeReq({}))).toBe(false);
  });

  it("monta headers do GitHub com Authorization apenas quando há token", () => {
    expect(githubApiHeaders()).toEqual({
      "User-Agent": "QueroVagas-DevTrustEngine/1.0",
      Accept: "application/vnd.github+json",
    });
    expect(githubApiHeaders("abc").Authorization).toBe("Bearer abc");
  });
});

describe("normalizeApiPath", () => {
  const run = (url: string) => {
    const req = fakeReq({ url });
    const next = vi.fn() as unknown as NextFunction;
    normalizeApiPath(req, {} as Response, next);
    expect(next).toHaveBeenCalledOnce();
    return req.url;
  };

  it("remove o prefixo /api", () => {
    expect(run("/api/jobs/stats")).toBe("/jobs/stats");
    expect(run("/api")).toBe("/");
  });

  it("resolve o rewrite da Vercel (?path=) preservando os demais parâmetros", () => {
    expect(run("/api/index?path=%2Fjobs&page=2")).toBe("/jobs?page=2");
    expect(run("/api/index?path=/companies")).toBe("/companies");
  });
});

describe("catálogo de empresas (fonte única)", () => {
  it("a API usa o mesmo catálogo compartilhado com o frontend", () => {
    expect(readCatalog()).toBe(initialMonitoredCompanies);
    expect(initialMonitoredCompanies.length).toBeGreaterThan(1000);
  });

  it("não possui ids duplicados", () => {
    const ids = new Set(initialMonitoredCompanies.map((c) => c.id));
    expect(ids.size).toBe(initialMonitoredCompanies.length);
  });
});
