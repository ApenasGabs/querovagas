import { Router, type Request, type Response } from "express";
import { mapDbSuggestionRow, readSuggestions, writeSuggestions } from "../companies/suggestionsStore.ts";
import type { CompanyRecord } from "../companies/types.ts";
import { supabase } from "../config.ts";

export const suggestionsRouter = Router();

// POST /company-suggestions - Cria nova sugestão comunitária diretamente no Supabase
suggestionsRouter.post("/company-suggestions", async (req: Request, res: Response) => {
  try {
    const { name, careerUrl, ats = "OUTRO", notes, suggestedBy } = req.body || {};
    const trimmedName = String(name || "").trim();
    const trimmedUrl = String(careerUrl || "").trim();

    if (!trimmedName) {
      res.status(400).json({ error: "O nome da empresa é obrigatório." });
      return;
    }
    if (!trimmedUrl) {
      res.status(400).json({ error: "O link de carreiras da empresa é obrigatório." });
      return;
    }

    const slug = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "-")
      .replace(/-+/g, "-");

    // 1. Verifica se já existe no Supabase (public.company_suggestions)
    try {
      const { data: existingRows, error: findErr } = await supabase
        .from("company_suggestions")
        .select("*")
        .or(`slug.eq.${slug},career_url.ilike.${trimmedUrl}`)
        .limit(1);

      if (!findErr && Array.isArray(existingRows) && existingRows.length > 0) {
        const existingRow = existingRows[0] as Record<string, unknown>;
        const nextVotes = (Number(existingRow.votes_count) || 1) + 1;
        const { data: updatedRow, error: updateErr } = await supabase
          .from("company_suggestions")
          .update({ votes_count: nextVotes })
          .eq("id", existingRow.id as string)
          .select("*")
          .single();

        const mapped = mapDbSuggestionRow(
          (!updateErr && updatedRow ? (updatedRow as Record<string, unknown>) : {
            ...existingRow,
            votes_count: nextVotes,
          }),
        );

        const fallbackList = readSuggestions();
        const idx = fallbackList.findIndex((s) => s.id === mapped.id || s.slug === mapped.slug);
        if (idx >= 0) fallbackList[idx] = mapped;
        else fallbackList.unshift(mapped);
        writeSuggestions(fallbackList);

        res.status(200).json(mapped);
        return;
      }
    } catch {
      // Continua para verificação em fallback caso offline
    }

    // 2. Fallback para cache local caso a tabela ainda não esteja disponível no Supabase
    const suggestions = readSuggestions();
    const existingLocal = suggestions.find(
      (s) => s.slug === slug || (s.careerUrl && s.careerUrl.toLowerCase() === trimmedUrl.toLowerCase()),
    );

    if (existingLocal) {
      existingLocal.votesCount = (existingLocal.votesCount || 1) + 1;
      writeSuggestions(suggestions);
      res.status(200).json(existingLocal);
      return;
    }

    const newSuggestion: CompanyRecord = {
      id: `sug-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: trimmedName,
      slug,
      ats: String(ats).toUpperCase(),
      careerUrl: trimmedUrl,
      status: "SUGGESTED",
      activeJobsCount: 0,
      suggestedBy: suggestedBy ? String(suggestedBy).trim() : "Membro da Comunidade",
      votesCount: 1,
      notes: notes ? String(notes).trim() : undefined,
      createdAt: new Date().toISOString(),
    };

    // 3. Persiste diretamente na tabela public.company_suggestions do Supabase
    try {
      const { data: insertedRow, error: insertErr } = await supabase
        .from("company_suggestions")
        .insert({
          id: newSuggestion.id,
          name: newSuggestion.name,
          slug: newSuggestion.slug,
          ats: newSuggestion.ats,
          career_url: newSuggestion.careerUrl,
          status: newSuggestion.status,
          votes_count: newSuggestion.votesCount || 1,
          suggested_by: newSuggestion.suggestedBy,
          notes: newSuggestion.notes || null,
          created_at: newSuggestion.createdAt,
        })
        .select("*")
        .single();

      if (!insertErr && insertedRow) {
        const persisted = mapDbSuggestionRow(insertedRow as Record<string, unknown>);
        suggestions.unshift(persisted);
        writeSuggestions(suggestions);
        res.status(201).json(persisted);
        return;
      }
    } catch {
      // Ignora erro em caso de offline e mantém fallback resiliente
    }

    suggestions.unshift(newSuggestion);
    writeSuggestions(suggestions);
    res.status(201).json(newSuggestion);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao registrar sugestão";
    res.status(500).json({ error: msg });
  }
});

// GET /company-suggestions - Lista sugestões comunitárias diretamente do Supabase com fallback
suggestionsRouter.get("/company-suggestions", async (_req: Request, res: Response) => {
  try {
    let dbSuggestions: CompanyRecord[] = [];
    try {
      const { data: sugRows, error: sugErr } = await supabase
        .from("company_suggestions")
        .select("*")
        .order("votes_count", { ascending: false });

      if (!sugErr && Array.isArray(sugRows)) {
        dbSuggestions = sugRows.map((row) => mapDbSuggestionRow(row as Record<string, unknown>));
      }
    } catch {
      // Fallback para cache local caso offline
    }

    const mergedMap = new Map<string, CompanyRecord>();
    for (const item of dbSuggestions) {
      mergedMap.set(item.id, item);
    }
    for (const localItem of readSuggestions()) {
      if (!mergedMap.has(localItem.id)) {
        mergedMap.set(localItem.id, localItem);
      }
    }

    const suggestions = Array.from(mergedMap.values());
    suggestions.sort((a, b) => (b.votesCount || 0) - (a.votesCount || 0));
    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=180");
    res.json(suggestions);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao carregar sugestões";
    res.status(500).json({ error: msg });
  }
});

// POST /company-suggestions/:id/upvote - Apoiar sugestão com voto comunitário persistido no Supabase
suggestionsRouter.post("/company-suggestions/:id/upvote", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;

    // 1. Tenta localizar e atualizar diretamente no Supabase
    try {
      const { data: existingRow, error: findErr } = await supabase
        .from("company_suggestions")
        .select("*")
        .eq("id", id)
        .maybeSingle();

      if (!findErr && existingRow) {
        const rowObj = existingRow as Record<string, unknown>;
        const nextVotes = (Number(rowObj.votes_count) || 1) + 1;
        await supabase
          .from("company_suggestions")
          .update({ votes_count: nextVotes })
          .eq("id", id);

        const suggestions = readSuggestions();
        const localTarget = suggestions.find((s) => s.id === id);
        if (localTarget) {
          localTarget.votesCount = nextVotes;
          writeSuggestions(suggestions);
        }

        res.json({ id, votesCount: nextVotes });
        return;
      }
    } catch {
      // Continua para fallback se Supabase estiver inacessível
    }

    // 2. Fallback para cache em memória
    const suggestions = readSuggestions();
    const target = suggestions.find((s) => s.id === id);

    if (!target) {
      res.status(404).json({ error: "Sugestão não encontrada" });
      return;
    }

    target.votesCount = (target.votesCount || 1) + 1;
    writeSuggestions(suggestions);

    res.json({ id: target.id, votesCount: target.votesCount });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Erro ao apoiar sugestão";
    res.status(500).json({ error: msg });
  }
});
