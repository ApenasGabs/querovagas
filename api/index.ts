import express from "express";
import { corsMiddleware, normalizeApiPath } from "./_lib/http/middleware.ts";
import { authRouter } from "./_lib/routes/auth.ts";
import { companiesRouter } from "./_lib/routes/companies.ts";
import { cvMatchRouter } from "./_lib/routes/cvMatch.ts";
import { jobsRouter } from "./_lib/routes/jobs.ts";
import { proxyRouter } from "./_lib/routes/proxy.ts";
import { suggestionsRouter } from "./_lib/routes/suggestions.ts";

// Composição da API do QueroVagas (Express). Cada domínio vive em api/_lib/routes/*.
// A ordem de registro é relevante: o proxy bruto (/v1, /rest/v1) fica por último.
const app = express();
app.disable("x-powered-by");

// Limite ampliado para comportar texto de currículo + descrição de vaga (análise CV × Vaga)
app.use(express.json({ limit: "256kb" }));
app.use(corsMiddleware);
app.use(normalizeApiPath);

app.use(jobsRouter);
app.use(authRouter);
app.use(cvMatchRouter);
app.use(companiesRouter);
app.use(suggestionsRouter);
app.use(proxyRouter);

export default app;
