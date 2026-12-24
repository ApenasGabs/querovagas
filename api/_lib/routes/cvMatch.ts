import { Router } from "express";
import { createCvMatchHandler } from "../cvMatch.ts";
import { createLearningPathHandler } from "../learningPath.ts";
import { verifyTrustToken } from "../trust.ts";

export const cvMatchRouter = Router();

// Análise de compatibilidade Currículo × Vaga com IA (BYOK — chave do usuário, nunca persistida)
cvMatchRouter.post("/cv-match/analyze", createCvMatchHandler({ verifyTrust: verifyTrustToken }));
// Trilha de estudos a partir das lacunas da análise (BYOK, sob demanda; trilha não é persistida no servidor)
cvMatchRouter.post("/cv-match/learning-path", createLearningPathHandler({ verifyTrust: verifyTrustToken }));
