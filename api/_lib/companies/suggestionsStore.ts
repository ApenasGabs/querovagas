import type { CompanyRecord } from "./types.ts";

// Armazenamento em memória com catálogo consolidado (funciona em Node, Edge, Serverless e JSDOM)
const communitySuggestions: CompanyRecord[] = [];

export const readSuggestions = (): CompanyRecord[] => {
  return [...communitySuggestions];
};

export const writeSuggestions = (list: CompanyRecord[]): void => {
  communitySuggestions.length = 0;
  communitySuggestions.push(...list);
};

export const mapDbSuggestionRow = (s: Record<string, unknown>): CompanyRecord => ({
  id: s.id as string,
  name: s.name as string,
  slug: s.slug as string,
  ats: (s.ats as string) || "OUTRO",
  careerUrl: s.career_url as string,
  status: ((s.status as CompanyRecord["status"]) || "SUGGESTED"),
  activeJobsCount: 0,
  suggestedBy: (s.suggested_by as string) || "Membro da Comunidade",
  votesCount: Number(s.votes_count) || 1,
  notes: (s.notes as string) || undefined,
  createdAt: (s.created_at as string) || new Date().toISOString(),
});
