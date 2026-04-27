const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"

// ── Research ──────────────────────────────────────────────────────────────────

export interface SearchRecord {
  id: number
  intent: string
  linkup_query: string | null
  linkup_depth: string | null
  result_count: number
  gfs_commit_hash: string | null
  schema_snapshot: { columns: string[]; count: number } | null
  has_cache: boolean
  created_at: string
}

export interface SearchResults {
  search_id: number
  columns: string[]
  rows: Record<string, unknown>[]
  count: number
}

export async function runSearch(intent: string): Promise<SearchRecord> {
  const res = await fetch(`${API}/research/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ intent }),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function listSearches(): Promise<SearchRecord[]> {
  const res = await fetch(`${API}/research/searches`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function getSearchResults(searchId: number): Promise<SearchResults> {
  const res = await fetch(`${API}/research/searches/${searchId}/results`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ── Contacts ──────────────────────────────────────────────────────────────────

export interface Contact {
  id: number
  name: string
  domain: string
  country: string | null
  employee_count: number | null
  funding_stage: string | null
  technologies: string[] | null
  linkedin_url: string | null
  extra_fields: Record<string, unknown> | null
  first_seen_search_id: number | null
  migrated_at: string | null
}

export async function listContacts(q?: string): Promise<Contact[]> {
  const url = q ? `${API}/contacts?q=${encodeURIComponent(q)}` : `${API}/contacts`
  const res = await fetch(url)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function migrateContacts(
  searchId: number,
  approvedDomains: string[],
  approvedColumns: string[]
): Promise<{ migrated: number; skipped: number; contacts_total: number }> {
  const res = await fetch(`${API}/migrate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      search_id: searchId,
      approved_domains: approvedDomains,
      approved_columns: approvedColumns,
    }),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ── GFS ───────────────────────────────────────────────────────────────────────

export interface GfsCommit {
  hash: string
  full_hash: string
  branch: string
  is_head: boolean
  author: string
  date: string
  message: string
}

export interface GfsStatus {
  current_branch: string
  compute: {
    connection_string: string
    container_status: string
  }
}

export interface GfsDiff {
  hash_a: string
  hash_b: string
  run_a: { hash: string; message: string; date: string }
  run_b: { hash: string; message: string; date: string }
  schema_changes: Record<string, unknown>
  summary: { added: number; removed: number; changed: number; unchanged: number }
  added: Record<string, unknown>[]
  removed: Record<string, unknown>[]
  changed: { before: Record<string, unknown>; after: Record<string, unknown> }[]
  unchanged: Record<string, unknown>[]
}

export async function gfsLog(n = 50): Promise<GfsCommit[]> {
  const res = await fetch(`${API}/gfs/log?n=${n}`)
  if (!res.ok) return []
  const data = await res.json()
  return data.commits ?? data
}

export async function gfsCheckout(ref: string) {
  const res = await fetch(`${API}/gfs/checkout`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref }),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function gfsDiff(hashA: string, hashB: string): Promise<GfsDiff> {
  const res = await fetch(`${API}/gfs/diff?hash_a=${hashA}&hash_b=${hashB}`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

export async function gfsStatus(): Promise<GfsStatus | null> {
  const res = await fetch(`${API}/gfs/status`)
  if (!res.ok) return null
  return res.json()
}

// ── Static schema ─────────────────────────────────────────────────────────────

export interface StaticColumn {
  column: string
  type: string
  nullable: string
  default: string | null
}

export async function getStaticSchema(): Promise<StaticColumn[]> {
  const res = await fetch(`${API}/research/schema`)
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ── Migration ─────────────────────────────────────────────────────────────────

export async function generateMigrationScript(
  searchId: number,
  domains: string[],
  newColumns: string[],
  rows: Record<string, unknown>[],
  existingSchema: StaticColumn[]
): Promise<Response> {
  return fetch(`${API}/research/migrate-script`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      search_id: searchId,
      domains,
      new_columns: newColumns,
      rows,
      existing_schema: existingSchema,
    }),
  })
}

export async function executeMigration(
  sql: string
): Promise<{ success: boolean; statements: number; message: string }> {
  const res = await fetch(`${API}/research/execute-migration`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sql }),
  })
  if (!res.ok) throw new Error(await res.text())
  return res.json()
}

// ── LLM analysis ──────────────────────────────────────────────────────────────

export async function analyzeResults(
  results_a: Record<string, unknown>[],
  results_b: Record<string, unknown>[],
  context: string
): Promise<Response> {
  return fetch(`${API}/research/analyze`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ results_a, results_b, context }),
  })
}
