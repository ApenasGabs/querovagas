import { createClient } from "@supabase/supabase-js";

// URL e chave anon do Supabase (a chave anon é pública por design; o acesso é controlado por RLS).
export const targetBase =
  process.env.VITE_SUPABASE_URL ||
  "https://gglsmwtyrwadwxyvevmr.supabase.co";

export const anonKey =
  process.env.VITE_SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImdnbHNtd3R5cndhZHd4eXZldm1yIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk1MTI1MDIsImV4cCI6MjEwNTA4ODUwMn0.jSRnLVyzCse-Q1xiQ3--BwU4knRDvDSiaZpLEcY38bY";

export const supabase = createClient(targetBase, anonKey);
