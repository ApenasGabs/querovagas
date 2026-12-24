export const JOB_LIST_COLUMNS =
  "id,title,company,location,work_model,salary,contract_type,seniority_level,url,source,stack,scraped_at,is_tech";

/** Converte uma linha da tabela `jobs` (snake_case) no contrato JSON da API (camelCase). */
export const mapJobRow = (row: Record<string, unknown>) => {
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    location: row.location,
    workModel: row.work_model || row.workModel || "NAO_INFORMADO",
    salary: row.salary || undefined,
    contractType: row.contract_type || row.contractType || "CLT",
    seniorityLevel: row.seniority_level || row.seniorityLevel || "NAO_INFORMADO",
    url: row.url,
    source: row.source,
    stack: Array.isArray(row.stack) ? row.stack : [],
    scrapedAt: row.scraped_at || row.scrapedAt || new Date().toISOString(),
    description: row.description || undefined,
    isTech: row.is_tech ?? true,
  };
};
