import { Router, type Request, type Response } from "express";
import { getCached, setCached } from "../cache.ts";
import { supabase } from "../config.ts";
import { CITY_QUERY_MAP, UF_QUERY_MAP } from "../jobs/locationQueryMaps.ts";
import { JOB_LIST_COLUMNS, mapJobRow } from "../jobs/mapJobRow.ts";
import { isRequestTrusted } from "../trust.ts";

export const jobsRouter = Router();

// -------------------------------------------------------------
// 1. PARSER ENDPOINT: POST /jobs (e GET /jobs)
// Recebe payload limpo do frontend e monta a query para o backend escondido
// -------------------------------------------------------------
export const handleJobsParser = async (req: Request, res: Response): Promise<void> => {
  const params = req.method === "POST" ? req.body || {} : req.query || {};
  const {
    search = "",
    seniority = "ALL",
    workModel = "ALL",
    location = "ALL",
    source = "ALL",
    stack = "",
    page = 1,
    pageSize = 12,
  } = params;

  const numPage = Number(page) || 1;
  const numPageSize = Math.min(Math.max(Number(pageSize) || 12, 1), 50);

  // Interceptador de Proteção: Validação de Membro Verificado
  if (!isRequestTrusted(req, params.trustToken)) {
    res.setHeader("Cache-Control", "private, no-cache, no-store, must-revalidate");
    res.json({
      jobs: [],
      total: 0,
      page: numPage,
      pageSize: numPageSize,
      totalPages: 0,
    });
    return;
  }

  const cacheKey = `jobs:${String(search).trim().toLowerCase()}:${seniority}:${workModel}:${location}:${source}:${stack}:${numPage}:${numPageSize}`;
  const cachedPage = getCached<Record<string, unknown>>(cacheKey);
  if (cachedPage) {
    if (req.method === "GET") {
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=180");
      res.setHeader("Vary", "x-trust-token, Accept-Encoding");
    }
    res.json(cachedPage);
    return;
  }

  let query = supabase
    .from("jobs")
    .select(JOB_LIST_COLUMNS, { count: "exact" })
    .eq("is_tech", true);

  if (typeof search === "string" && search.trim()) {
    const q = search.trim().replace(/[,()"]/g, " ").trim();
    if (q) {
      query = query.or(
        `title.ilike.%${q}%,company.ilike.%${q}%,location.ilike.%${q}%,description.ilike.%${q}%`,
      );
    }
  }

  if (seniority && seniority !== "ALL") {
    query = query.eq("seniority_level", String(seniority));
  }

  if (workModel && workModel !== "ALL") {
    query = query.eq("work_model", String(workModel));
  }

  const loc = String(location);
  if (loc === "SP_REGION") {
    query = query
      .or(
        'location.ilike."*São Paulo*",location.ilike."*Sao Paulo*",location.ilike."*Campinas*",location.ilike."*, SP*",location.ilike."*- SP*",location.ilike."*/SP*",location.ilike."*Barueri*",location.ilike."*Osasco*",location.ilike."*Santo André*",location.ilike."*São Bernardo*",location.ilike."*São Caetano*",location.ilike."*Sorocaba*",location.ilike."*Jundiaí*",location.ilike."*Ribeirão Preto*",location.ilike."*São Carlos*",location.ilike."*Indaiatuba*",location.ilike."*Hortolândia*",location.ilike."*Valinhos*",location.ilike."*Vinhedo*",location.ilike."*Alphaville*",location.ilike."*Guarulhos*",location.ilike."*Santos*"',
      )
      .not("location", "ilike", "%Spain%");
  } else if (loc === "BRASIL") {
    query = query
      .or(
        'location.ilike."*Brasil*",location.ilike."*Brazil*",location.ilike."*, BR*",location.ilike."*São Paulo*",location.ilike."*Campinas*"',
      )
      .not("location", "ilike", "%Spain%");
  } else if (loc === "INTERNACIONAL") {
    query = query
      .not("location", "ilike", "%Brasil%")
      .not("location", "ilike", "%Brazil%")
      .not("location", "ilike", "%, BR%")
      .not("location", "ilike", "%São Paulo%")
      .not("location", "ilike", "%Campinas%");
  } else if (loc.startsWith("CITY_") && CITY_QUERY_MAP[loc]) {
    const patterns = CITY_QUERY_MAP[loc]
      .map((p) => `location.ilike."${p}"`)
      .join(",");
    query = query.or(patterns);
  } else if (loc.startsWith("UF_") && UF_QUERY_MAP[loc]) {
    const { uf, names } = UF_QUERY_MAP[loc];
    const patterns = [
      `location.ilike."*, ${uf}*"`,
      `location.ilike."*- ${uf}*"`,
      `location.ilike."*/${uf}*"`,
      `location.ilike."*${uf},*"`,
      ...names.map((n) => `location.ilike."${n}"`),
    ].join(",");
    query = query.or(patterns);
    if (uf === "SP") {
      query = query.not("location", "ilike", "%Spain%");
    }
  } else if (loc && loc !== "ALL") {
    query = query.ilike("location", `%${loc}%`);
  }

  if (source && source !== "ALL") {
    query = query.eq("source", String(source));
  }

  if (typeof stack === "string" && stack.trim() && stack !== "ALL") {
    query = query.contains("stack", [stack.trim()]);
  }

  const from = (numPage - 1) * numPageSize;
  const to = from + numPageSize - 1;

  try {
    const { data, count, error } = await query
      .order("scraped_at", { ascending: false })
      .range(from, to);

    if (error) {
      res.status(500).json({ error: error.message });
      return;
    }

    const rawJobs = data || [];
    const jobs = rawJobs.map((row: Record<string, unknown>) => mapJobRow(row));

    const total = count || jobs.length;
    const totalPages = Math.ceil(total / numPageSize) || 1;

    const payload = {
      jobs,
      total,
      page: numPage,
      pageSize: numPageSize,
      totalPages,
    };
    setCached(cacheKey, payload, 60_000);

    if (req.method === "GET") {
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=180");
      res.setHeader("Vary", "x-trust-token, Accept-Encoding");
    }
    res.json(payload);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao consultar vagas";
    res.status(500).json({ error: msg });
  }
};

jobsRouter.post("/jobs", handleJobsParser);
jobsRouter.get("/jobs", handleJobsParser);

jobsRouter.get("/jobs/stats", async (_req: Request, res: Response) => {
  try {
    const cachedStats = getCached<Record<string, unknown>>("jobs:stats");
    if (cachedStats) {
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
      res.json(cachedStats);
      return;
    }

    // 1. Tenta carregar as métricas agregadas completas via RPC no banco
    const { data: rpcStats, error: rpcError } = await supabase.rpc("get_job_stats");
    if (
      !rpcError &&
      rpcStats &&
      typeof rpcStats === "object" &&
      typeof (rpcStats as Record<string, unknown>).totalJobs === "number"
    ) {
      setCached("jobs:stats", rpcStats, 300_000);
      res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
      res.json(rpcStats);
      return;
    }

    // 2. Fallback paginado para superar o limite padrão de 1.000 linhas do PostgREST
    const allRows: Record<string, unknown>[] = [];
    let from = 0;
    const step = 1000;
    while (true) {
      const { data, error } = await supabase
        .from("jobs")
        .select("work_model, seniority_level, source")
        .eq("is_tech", true)
        .range(from, from + step - 1);

      if (error || !data || data.length === 0) break;
      allRows.push(...(data as Record<string, unknown>[]));
      if (data.length < step) break;
      from += step;
    }

    const byModel: Record<string, number> = {};
    const bySeniority: Record<string, number> = {};
    const bySource: Record<string, number> = {};

    for (const row of allRows) {
      const model = typeof row.work_model === "string" ? row.work_model : "NAO_INFORMADO";
      const seniority =
        typeof row.seniority_level === "string" ? row.seniority_level : "NAO_INFORMADO";
      const src = typeof row.source === "string" ? row.source : "OUTRO";

      byModel[model] = (byModel[model] || 0) + 1;
      bySeniority[seniority] = (bySeniority[seniority] || 0) + 1;
      bySource[src] = (bySource[src] || 0) + 1;
    }

    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.json({
      totalJobs: allRows.length,
      byModel,
      bySeniority,
      bySource,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao carregar estatísticas";
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: msg });
  }
});

jobsRouter.get("/jobs/popular-stacks", async (_req: Request, res: Response) => {
  try {
    const { data: rpcStacks, error: rpcError } = await supabase.rpc("get_popular_stacks", {
      limit_count: 15,
    });
    if (!rpcError && Array.isArray(rpcStacks) && rpcStacks.length > 0) {
      res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1200");
      res.json(
        rpcStacks.filter((s): s is string => typeof s === "string" && s.trim().length > 0),
      );
      return;
    }

    const { data, error } = await supabase
      .from("jobs")
      .select("stack")
      .eq("is_tech", true)
      .limit(1000);

    if (error || !data) {
      res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
      res.json([]);
      return;
    }

    const counts = new Map<string, number>();
    for (const row of data as Array<{ stack?: unknown }>) {
      if (Array.isArray(row.stack)) {
        for (const item of row.stack) {
          if (typeof item === "string" && item.trim()) {
            const normalized = item.trim();
            counts.set(normalized, (counts.get(normalized) || 0) + 1);
          }
        }
      }
    }

    const topStacks = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name)
      .slice(0, 15);

    res.setHeader("Cache-Control", "public, s-maxage=600, stale-while-revalidate=1200");
    res.json(topStacks);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao carregar stacks populares";
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: msg });
  }
});

jobsRouter.get("/jobs/:id", async (req: Request, res: Response) => {
  if (!isRequestTrusted(req)) {
    res.setHeader("Cache-Control", "private, no-cache, no-store, must-revalidate");
    res.status(404).json({ error: "Vaga não encontrada" });
    return;
  }

  try {
    const { data, error } = await supabase
      .from("jobs")
      .select("*")
      .eq("id", req.params.id)
      .single();

    if (error || !data) {
      res.setHeader("Cache-Control", "private, no-cache, no-store, must-revalidate");
      res.status(404).json({ error: "Vaga não encontrada" });
      return;
    }

    res.setHeader("Cache-Control", "public, s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Vary", "x-trust-token, Accept-Encoding");
    res.json(mapJobRow(data as Record<string, unknown>));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao buscar vaga";
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({ error: msg });
  }
});
