import { initialMonitoredCompanies } from "../../../shared/data/monitoredCompanies.ts";
import type { CompanyRecord } from "./types.ts";

/** Catálogo embutido usado como fallback quando a tabela `companies` do Supabase está inacessível. */
export const readCatalog = (): CompanyRecord[] => {
  return initialMonitoredCompanies;
};
