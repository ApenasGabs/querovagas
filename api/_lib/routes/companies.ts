import { Router, type Request, type Response } from "express";
import { readCatalog } from "../companies/catalog.ts";
import { readSuggestions } from "../companies/suggestionsStore.ts";
import type { CompanyRecord } from "../companies/types.ts";
import { supabase } from "../config.ts";
import { isRequestTrusted } from "../trust.ts";

export const companiesRouter = Router();

// GET /companies - Lista consolidada de empresas monitoradas e sugeridas
companiesRouter.get("/companies", async (req: Request, res: Response) => {
  try {
    const { search = "", ats = "ALL", status = "ALL" } = req.query;

    // 1. Busca empresas cadastradas diretamente na tabela public.companies no Supabase
    const dbCompanies: CompanyRecord[] = [];
    try {
      let offset = 0;
      const pageSize = 1000;
      while (true) {
        const { data: compRows, error: compErr } = await supabase
          .from("companies")
          .select("id, name, slug, ats, career_url, status, active_jobs_count, has_tech_jobs")
          .order("name", { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (compErr || !Array.isArray(compRows) || compRows.length === 0) {
          break;
        }

        const mapped: CompanyRecord[] = compRows.map((row: Record<string, unknown>) => ({
          id: (row.id as string) || `comp-${String(row.ats || "outro").toLowerCase()}-${row.slug}`,
          name: row.name as string,
          slug: row.slug as string,
          ats: row.ats as string,
          careerUrl: row.career_url as string,
          status: (row.status as "MONITORED" | "SUGGESTED") || "MONITORED",
          activeJobsCount: (row.active_jobs_count as number) || 0,
          hasTechJobs: (row.has_tech_jobs as boolean) ?? true,
        }));

        dbCompanies.push(...mapped);
        if (compRows.length < pageSize) {
          break;
        }
        offset += pageSize;
      }
    } catch (e) {
      console.warn("[API] Falha ao consultar tabela companies no Supabase:", e);
    }

    // Fallback gracioso para catálogo embutido se a tabela estiver inacessível
    const catalog = dbCompanies.length > 0 ? dbCompanies : readCatalog();

    // 2. Busca sugestões comunitárias cadastradas no Supabase
    let communityList: CompanyRecord[] = [];
    try {
      const { data: sugRows, error: sugErr } = await supabase
        .from("company_suggestions")
        .select("*")
        .order("votes_count", { ascending: false });

      if (!sugErr && Array.isArray(sugRows) && sugRows.length > 0) {
        communityList = sugRows.map((s: Record<string, unknown>) => ({
          id: s.id as string,
          name: s.name as string,
          slug: s.slug as string,
          ats: s.ats as string,
          careerUrl: s.career_url as string,
          status: "SUGGESTED" as const,
          activeJobsCount: 0,
          suggestedBy: (s.suggested_by as string) || "Comunidade",
          votesCount: (s.votes_count as number) || 1,
          notes: s.notes as string | undefined,
          createdAt: s.created_at as string,
        }));
      }
    } catch {
      // Ignora erro e continua com fallback local
    }

    const suggestions = communityList.length > 0 ? communityList : readSuggestions();

    // 3. Busca contagem de vagas ativas no Supabase para atualizar a quantidade por empresa
    const companyJobCounts: Record<string, { count: number; source: string; sampleUrl: string }> = {};
    try {
      const { data: rpcCounts, error: rpcErr } = await supabase.rpc("get_company_active_counts");
      if (!rpcErr && Array.isArray(rpcCounts) && rpcCounts.length > 0) {
        for (const row of rpcCounts as Array<Record<string, unknown>>) {
          const compName = String(row.company || "").trim();
          if (!compName) continue;
          const key = compName.toLowerCase();
          companyJobCounts[key] = {
            count: Number(row.active_count || row.count || 0),
            source: String(row.source || "OUTRO"),
            sampleUrl: String(row.sample_url || row.sampleUrl || ""),
          };
        }
      } else {
        const { data } = await supabase
          .from("jobs")
          .select("company, source, url")
          .eq("is_tech", true)
          .limit(2000);
        if (data && Array.isArray(data)) {
          for (const row of data) {
            const compName = (row.company || "").trim();
            if (!compName) continue;
            const key = compName.toLowerCase();
            if (!companyJobCounts[key]) {
              companyJobCounts[key] = {
                count: 0,
                source: row.source || "OUTRO",
                sampleUrl: row.url || "",
              };
            }
            companyJobCounts[key].count++;
          }
        }
      }
    } catch {
      // Continua sem contagem atualizada do Supabase em caso de erro
    }

    const companyMap = new Map<string, CompanyRecord>();

    // 4. Adiciona catálogo base (do Supabase ou fallback)
    for (const c of catalog) {
      const normKey = c.name.toLowerCase();
      const jobInfo = companyJobCounts[normKey];
      companyMap.set(c.slug, {
        ...c,
        activeJobsCount: jobInfo ? jobInfo.count : (c.activeJobsCount || 0),
        status: "MONITORED",
      });
    }

    // 5. Adiciona empresas encontradas no Supabase que porventura não estavam no catálogo estático
    for (const [normKey, info] of Object.entries(companyJobCounts)) {
      const matching = Array.from(companyMap.values()).find(
        (c) => c.name.toLowerCase() === normKey,
      );
      if (!matching) {
        const slug = normKey.replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-");
        // Extrai URL limpa a partir do sampleUrl
        let careerUrl = info.sampleUrl;
        try {
          const parsed = new URL(info.sampleUrl);
          careerUrl = `${parsed.protocol}//${parsed.hostname}`;
        } catch {
          // Mantém URL original
        }

        const properName = normKey
          .split(" ")
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(" ");

        companyMap.set(slug, {
          id: `supabase-${slug}`,
          name: properName,
          slug,
          ats: info.source,
          careerUrl,
          status: "MONITORED",
          activeJobsCount: info.count,
        });
      }
    }

    // 6. Adiciona sugestões da comunidade
    for (const sug of suggestions) {
      companyMap.set(sug.id, sug);
    }

    let result = Array.from(companyMap.values());

    // 5. Aplica filtros
    if (typeof search === "string" && search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.slug.includes(q) ||
          c.ats.toLowerCase().includes(q) ||
          (c.careerUrl && c.careerUrl.toLowerCase().includes(q)),
      );
    }

    if (ats && ats !== "ALL") {
      result = result.filter((c) => c.ats.toUpperCase() === String(ats).toUpperCase());
    }

    if (status && status !== "ALL") {
      result = result.filter((c) => c.status === status);
    }

    // Ordenação: primeiro empresas com vagas ativas, depois por número de vagas ou votos
    result.sort((a, b) => {
      const countA = a.activeJobsCount || 0;
      const countB = b.activeJobsCount || 0;
      if (countA !== countB) return countB - countA;
      const votesA = a.votesCount || 0;
      const votesB = b.votesCount || 0;
      if (votesA !== votesB) return votesB - votesA;
      return a.name.localeCompare(b.name);
    });

    // Sanitiza activeJobsCount caso não possua token de desenvolvedor verificado (Stealth)
    if (!isRequestTrusted(req)) {
      result = result.map((c) => ({
        ...c,
        activeJobsCount: 0,
      }));
    }

    res.setHeader("Cache-Control", "public, s-maxage=1800, stale-while-revalidate=3600");
    res.setHeader("Vary", "x-trust-token, Accept-Encoding");
    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao carregar radar de empresas";
    res.status(500).json({ error: msg });
  }
});
