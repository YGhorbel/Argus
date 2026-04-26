const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"

export type RunStatus =
  | "draft"
  | "challenged"
  | "searched"
  | "deduped"
  | "scored"
  | "exported"

export interface Run {
  id: number
  hypothesis: string
  challenge_response: string | null
  refined_hypothesis: string | null
  linkup_query: string | null
  status: RunStatus
  icp_profile_id: number | null
  gfs_commit: string | null
  linkup_depth: string | null
  created_at: string
  updated_at: string
  company_count: number
  tier_counts: Record<string, number>
  new_count: number
  companies?: Company[]
}

export interface Company {
  id: number
  run_id: number
  name: string
  domain: string | null
  employee_count: number | null
  country: string | null
  description: string | null
  technologies: string[]
  funding_stage: string | null
  dedup_status: "new" | "already_known" | "re_engaged"
  first_seen_run_id: number | null
  first_seen_at: string | null
  icp_score: number | null
  icp_tier: "A" | "B" | "C" | "D" | null
  score_breakdown: Record<string, number> | null
  disqualified: boolean
  disqualification_reason: string | null
  linkup_sources: string[] | null
  enriched: boolean
  created_at: string
}

export interface ICPProfile {
  id: number
  name: string
  business_description: string
  signal_weights: Record<string, number>
  bonuses: Record<string, number>
  disqualifiers: Array<{ slug: string; reason: string }>
  size_sweet_spot_min: number
  size_sweet_spot_max: number
  is_default: boolean
}

export interface SearchResult {
  companies: Company[]
  summary: { new: number; already_known: number }
}

export interface RunSummary {
  id: number
  gfs_commit: string | null
  hypothesis: string
  created_at: string
}

export interface CompanyDiff {
  before: Company
  after: Company
  score_delta: number
  changed_fields: string[]
}

export interface RunDiff {
  run_a: RunSummary
  run_b: RunSummary
  summary: { added: number; removed: number; changed: number; unchanged: number }
  added: Company[]
  removed: Company[]
  changed: CompanyDiff[]
  unchanged: Company[]
}

async function apiFetch<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    headers: { "Content-Type": "application/json", ...options?.headers },
    ...options,
  })
  if (!res.ok) {
    const detail = await res.text()
    throw new Error(`API ${res.status}: ${detail}`)
  }
  return res.json() as Promise<T>
}

export async function createRun(
  hypothesis: string,
  icpProfileId?: number
): Promise<Run> {
  return apiFetch<Run>("/runs", {
    method: "POST",
    body: JSON.stringify({ hypothesis, icp_profile_id: icpProfileId ?? null }),
  })
}

export async function getRuns(): Promise<Run[]> {
  return apiFetch<Run[]>("/runs")
}

export async function getRun(id: number): Promise<Run> {
  return apiFetch<Run>(`/runs/${id}`)
}

export async function deleteRun(id: number): Promise<void> {
  await apiFetch(`/runs/${id}`, { method: "DELETE" })
}

export function challengeRun(id: number): Promise<Response> {
  return fetch(`${API_URL}/runs/${id}/challenge`, { method: "POST" })
}

export async function updateRefinedHypothesis(
  id: number,
  refined_hypothesis: string
): Promise<void> {
  await apiFetch(`/runs/${id}/hypothesis`, {
    method: "PATCH",
    body: JSON.stringify({ refined_hypothesis }),
  })
}

export async function buildQuery(
  id: number
): Promise<{ linkup_query: string }> {
  return apiFetch<{ linkup_query: string }>(`/runs/${id}/build-query`, {
    method: "POST",
  })
}

export async function updateQuery(id: number, linkup_query: string): Promise<Run> {
  return apiFetch<Run>(`/runs/${id}/query`, {
    method: "PATCH",
    body: JSON.stringify({ linkup_query }),
  })
}

export async function searchRun(id: number): Promise<SearchResult> {
  return apiFetch<SearchResult>(`/runs/${id}/search`, { method: "POST" })
}

export async function dedupRun(
  id: number
): Promise<{ new: number; already_known: number }> {
  return apiFetch<{ new: number; already_known: number }>(
    `/runs/${id}/dedup`,
    { method: "POST" }
  )
}

export async function scoreRun(
  id: number,
  profileId?: number
): Promise<{ scored: number }> {
  const params = profileId ? `?profile_id=${profileId}` : ""
  return apiFetch<{ scored: number }>(`/runs/${id}/score${params}`, {
    method: "POST",
  })
}

export async function getCompanies(
  id: number,
  includeKnown?: boolean
): Promise<Company[]> {
  const params = includeKnown ? "?include_known=true" : ""
  return apiFetch<Company[]>(`/runs/${id}/companies${params}`)
}

export async function getICPProfiles(): Promise<ICPProfile[]> {
  return apiFetch<ICPProfile[]>("/icp-profiles")
}

export async function createICPProfile(
  data: Partial<ICPProfile>
): Promise<ICPProfile> {
  return apiFetch<ICPProfile>("/icp-profiles", {
    method: "POST",
    body: JSON.stringify(data),
  })
}

export async function generateICPProfile(
  business_description: string
): Promise<ICPProfile> {
  return apiFetch<ICPProfile>("/icp-profiles/generate", {
    method: "POST",
    body: JSON.stringify({ business_description }),
  })
}

export async function commitExport(
  id: number
): Promise<{ commit_hash: string | null }> {
  return apiFetch<{ commit_hash: string | null }>(
    `/runs/${id}/export/commit`,
    { method: "POST" }
  )
}

export function exportCSV(id: number, includeReengaged?: boolean): string {
  const params = includeReengaged ? "?include_reengaged=true" : ""
  return `${API_URL}/runs/${id}/export/csv${params}`
}

export async function importCsvRun(file: File): Promise<Run> {
  const form = new FormData()
  form.append("file", file)
  const res = await fetch(`${API_URL}/runs/import-csv`, { method: "POST", body: form })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function reSearchRun(
  runId: number
): Promise<{ original_run_id: number; new_run_id: number }> {
  return apiFetch<{ original_run_id: number; new_run_id: number }>(
    `/runs/${runId}/re-search`,
    { method: "POST" }
  )
}

export async function getRunDiff(runA: number, runB: number): Promise<RunDiff> {
  const res = await fetch(`${API_URL}/runs/diff?run_a=${runA}&run_b=${runB}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ── GFS API ───────────────────────────────────────────────────────────────────

export interface GfsCommit {
  hash: string
  full_hash: string
  message: string
  date: string
  author: string
  is_head: boolean
  branch: string
}

export interface GfsStatus {
  current_branch: string
  compute: {
    connection_string: string
    container_status: string
  }
}

export interface GfsCheckoutResult {
  status: GfsStatus
  current_run: { id: number; hypothesis: string; status: string; gfs_commit: string | null } | null
}

export interface GfsDiff {
  run_a: { hash: string; message: string; date: string }
  run_b: { hash: string; message: string; date: string }
  summary: { added: number; removed: number; changed: number; unchanged: number; total_a: number; total_b: number }
  added: Company[]
  removed: Company[]
  changed: CompanyDiff[]
  unchanged: Company[]
}

export async function gfsLog(n = 50): Promise<GfsCommit[]> {
  const res = await fetch(`${API_URL}/gfs/log?n=${n}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function gfsStatus(): Promise<GfsStatus> {
  const res = await fetch(`${API_URL}/gfs/status`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function gfsCheckout(ref: string): Promise<GfsCheckoutResult> {
  const res = await fetch(`${API_URL}/gfs/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref }),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function gfsDiff(hashA: string, hashB: string): Promise<GfsDiff> {
  const res = await fetch(`${API_URL}/gfs/diff?hash_a=${hashA}&hash_b=${hashB}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}
