export interface CompanyRecord {
  id: string;
  name: string;
  slug: string;
  ats: string;
  careerUrl: string;
  status: "MONITORED" | "PENDING_CRAWLER" | "SUGGESTED";
  activeJobsCount?: number;
  hasTechJobs?: boolean;
  lastScrapedAt?: string;
  suggestedBy?: string;
  votesCount?: number;
  notes?: string;
  createdAt?: string;
}
