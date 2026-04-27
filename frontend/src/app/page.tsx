"use client"

import { useState, useCallback } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  runSearch, listSearches, getSearchResults, listContacts,
  type SearchRecord, type SearchResults,
} from "@/lib/api"
import { ResultsSheet } from "@/components/ResultsSheet"
import { DatabaseView } from "@/components/DatabaseView"
import { CompareView } from "@/components/CompareView"
import { Search, Database, GitCompare, Loader2, ChevronRight, ChevronDown, Eye } from "lucide-react"

type Tab = "search" | "database" | "compare"

interface SheetState {
  search: SearchRecord
  results: SearchResults | null
  loading: boolean
  open: boolean  // whether expanded in the sheet list
}

// ── Sidebar search row ────────────────────────────────────────────────────────

function SidebarSearchRow({
  search,
  onView,
  loading,
}: {
  search: SearchRecord
  onView: (s: SearchRecord) => void
  loading: boolean
}) {
  const date = new Date(search.created_at)
  const dateStr = date.toLocaleDateString("en-US", { month: "short", day: "numeric" })

  return (
    <div className="border-b border-term-border group hover:bg-term-s2 transition-colors">
      <div className="px-3 py-2.5">
        {/* Intent */}
        <div className="font-mono text-[10px] text-term-text leading-tight mb-1 truncate pr-6">
          {search.intent}
        </div>

        {/* Meta row */}
        <div className="flex items-center gap-2 font-mono text-[9px]">
          <span className="text-term-yellow tabular-nums font-black">{search.result_count}</span>
          <span className="text-term-dim">results</span>
          {search.gfs_commit_hash && (
            <span className="text-term-dim font-mono">{search.gfs_commit_hash.slice(0, 7)}</span>
          )}
          <span className="text-term-dim ml-auto">{dateStr}</span>
        </div>

        {/* View button — appears on hover */}
        <button
          onClick={() => onView(search)}
          disabled={loading}
          className="mt-1.5 flex items-center gap-1 font-mono text-[9px] font-black uppercase tracking-widest
            text-term-dim hover:text-term-yellow transition-colors disabled:opacity-40"
        >
          {loading
            ? <Loader2 className="w-3 h-3 animate-spin" />
            : <Eye className="w-3 h-3" />}
          {loading ? "loading…" : search.has_cache ? "view results" : "load from gfs"}
        </button>
      </div>
    </div>
  )
}

// ── Sidebar ───────────────────────────────────────────────────────────────────

function Sidebar({
  tab, setTab, contactCount, searches, loadingId, onViewSearch,
}: {
  tab: Tab
  setTab: (t: Tab) => void
  contactCount: number
  searches: SearchRecord[]
  loadingId: number | null
  onViewSearch: (s: SearchRecord) => void
}) {
  const tabs: { id: Tab; icon: typeof Search; label: string }[] = [
    { id: "search",   icon: Search,     label: "search"  },
    { id: "database", icon: Database,   label: "db"      },
    { id: "compare",  icon: GitCompare, label: "compare" },
  ]

  return (
    <aside className="w-[240px] shrink-0 border-r border-term-border flex flex-col h-[calc(100vh-57px)] sticky top-[57px]">
      {/* Tab strip */}
      <div className="flex border-b border-term-border shrink-0">
        {tabs.map(({ id, icon: Icon, label }) => (
          <button key={id} onClick={() => setTab(id)}
            className={`flex-1 flex flex-col items-center gap-0.5 py-2.5 transition-colors
              border-r last:border-r-0 border-term-border
              ${tab === id
                ? "bg-term-s2 text-term-yellow border-b-2 border-b-term-yellow -mb-px"
                : "text-term-dim hover:text-term-muted hover:bg-term-s2"
              }`}>
            <Icon className="w-3.5 h-3.5" />
            <span className="font-mono text-[8px] font-black uppercase tracking-widest">{label}</span>
          </button>
        ))}
      </div>

      {/* Contacts count badge */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-term-border shrink-0 bg-term-s2">
        <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
          static db contacts
        </span>
        <span className="font-mono text-[11px] font-black text-term-yellow tabular-nums">
          {contactCount}
        </span>
      </div>

      {/* Searches list — scrollable */}
      <div className="flex flex-col flex-1 overflow-hidden">
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-term-border shrink-0">
          <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">
            searches
          </span>
          <span className="font-mono text-[9px] tabular-nums text-term-dim">{searches.length}</span>
        </div>

        <div className="flex-1 overflow-y-auto">
          {searches.length === 0 && (
            <div className="px-3 py-6 font-mono text-[9px] text-term-dim uppercase tracking-widest text-center">
              no searches yet
            </div>
          )}
          {searches.map(s => (
            <SidebarSearchRow
              key={s.id}
              search={s}
              onView={onViewSearch}
              loading={loadingId === s.id}
            />
          ))}
        </div>
      </div>

      {/* GFS strength indicator */}
      <div className="border-t border-term-border px-3 py-2 shrink-0 bg-term-s2">
        <div className="flex items-center gap-1.5 font-mono text-[8px] text-term-dim">
          <span className="w-1 h-1 bg-term-green animate-pulse" />
          gfs: {searches.filter(s => s.gfs_commit_hash).length} commits
        </div>
      </div>
    </aside>
  )
}

// ── Sheet (single search result block) ───────────────────────────────────────

function Sheet({ sheet, onToggle }: { sheet: SheetState; onToggle: () => void }) {
  return (
    <div className="border-2 border-term-border">
      {/* Header */}
      <button
        onClick={onToggle}
        className="w-full flex items-center gap-2 px-3 py-2 bg-term-s2 border-b border-term-border hover:bg-term-s3 transition-colors text-left"
      >
        {sheet.open
          ? <ChevronDown className="w-3 h-3 text-term-dim shrink-0" />
          : <ChevronRight className="w-3 h-3 text-term-dim shrink-0" />}

        <span className="font-mono text-[10px] font-black text-term-yellow">#{sheet.search.id}</span>
        <span className="font-mono text-[10px] text-term-text truncate flex-1">{sheet.search.intent}</span>

        <div className="flex items-center gap-2 shrink-0 font-mono text-[9px]">
          <span className="text-term-muted tabular-nums">{sheet.search.result_count} results</span>
          {sheet.search.gfs_commit_hash && (
            <span className="text-term-dim">{sheet.search.gfs_commit_hash.slice(0, 7)}</span>
          )}
          <span className="text-term-green text-[8px] font-black uppercase tracking-widest">deep</span>
        </div>
      </button>

      {/* Body */}
      {sheet.open && (
        sheet.loading
          ? <div className="flex items-center gap-2 px-4 py-5 font-mono text-xs text-term-dim">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />Loading results…
            </div>
          : sheet.results
            ? <ResultsSheet columns={sheet.results.columns} rows={sheet.results.rows} />
            : <div className="px-4 py-4 font-mono text-xs text-term-dim">No results available</div>
      )}
    </div>
  )
}

// ── Search panel ──────────────────────────────────────────────────────────────

function SearchPanel({
  sheets, setSheets,
}: {
  sheets: SheetState[]
  setSheets: React.Dispatch<React.SetStateAction<SheetState[]>>
}) {
  const [intent, setIntent] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const qc = useQueryClient()

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!intent.trim() || loading) return
    const val = intent.trim()
    setIntent("")
    setLoading(true)
    setError(null)
    try {
      const record = await runSearch(val)
      qc.invalidateQueries({ queryKey: ["searches"] })

      const newSheet: SheetState = { search: record, results: null, loading: true, open: true }
      setSheets(p => [newSheet, ...p])

      try {
        const results = await getSearchResults(record.id)
        setSheets(p => p.map(s =>
          s.search.id === record.id ? { ...s, results, loading: false } : s
        ))
      } catch {
        setSheets(p => p.map(s =>
          s.search.id === record.id ? { ...s, loading: false } : s
        ))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed")
    } finally {
      setLoading(false)
    }
  }

  function toggleSheet(id: number) {
    setSheets(p => p.map(s => s.search.id === id ? { ...s, open: !s.open } : s))
  }

  return (
    <div className="flex flex-col gap-4 p-6 h-full overflow-y-auto">
      {/* Depth badge */}
      <div className="flex items-center gap-2 font-mono text-[9px] text-term-dim">
        <span className="w-1.5 h-1.5 bg-term-green animate-pulse" />
        always using <span className="text-term-green font-black">deep</span> linkup research ·
        results cached in static db
      </div>

      {/* Input */}
      <form onSubmit={submit} className="flex gap-2">
        <input
          value={intent}
          onChange={e => setIntent(e.target.value)}
          placeholder="What companies do you want to find?"
          disabled={loading}
          className="flex-1 bg-term-s2 border-2 border-term-border text-sm font-mono px-3 py-2
            text-term-text placeholder:text-term-dim focus:outline-none focus:border-term-yellow disabled:opacity-50"
        />
        <button type="submit" disabled={loading || !intent.trim()}
          className="flex items-center gap-2 btn-cta px-4 py-2 disabled:opacity-40 shrink-0">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          {loading ? "searching…" : "Search →"}
        </button>
      </form>

      {error && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-3 py-2 font-mono text-xs text-term-red">
          {error}
        </div>
      )}

      {sheets.length === 0 && !loading && (
        <div className="border-2 border-dashed border-term-border p-12 text-center font-mono text-[9px]
          text-term-dim uppercase tracking-widest">
          results appear here · click any search in sidebar to view it · use compare tab to migrate
        </div>
      )}

      {sheets.map(sheet => (
        <Sheet
          key={sheet.search.id}
          sheet={sheet}
          onToggle={() => toggleSheet(sheet.search.id)}
        />
      ))}
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function HomePage() {
  const [tab, setTab] = useState<Tab>("search")
  const [sheets, setSheets] = useState<SheetState[]>([])
  const [loadingId, setLoadingId] = useState<number | null>(null)

  const { data: contacts = [] } = useQuery({
    queryKey: ["contacts"],
    queryFn: () => listContacts(),
    staleTime: 30_000,
  })

  const { data: searches = [] } = useQuery({
    queryKey: ["searches"],
    queryFn: listSearches,
    refetchInterval: 15_000,
  })

  // Sidebar "view results" — loads into search tab
  const handleViewSearch = useCallback(async (search: SearchRecord) => {
    // Switch to search tab
    setTab("search")

    // If already in sheets, just toggle open
    const existing = sheets.find(s => s.search.id === search.id)
    if (existing) {
      setSheets(p => p.map(s => s.search.id === search.id ? { ...s, open: true } : s))
      return
    }

    // Load results
    setLoadingId(search.id)
    try {
      const results = await getSearchResults(search.id)
      setSheets(p => {
        // Don't add duplicate
        if (p.some(s => s.search.id === search.id)) return p
        return [{ search, results, loading: false, open: true }, ...p]
      })
    } catch {
      setSheets(p => {
        if (p.some(s => s.search.id === search.id)) return p
        return [{ search, results: null, loading: false, open: true }, ...p]
      })
    } finally {
      setLoadingId(null)
    }
  }, [sheets])

  return (
    <div className="flex h-[calc(100vh-57px)]">
      <Sidebar
        tab={tab}
        setTab={setTab}
        contactCount={contacts.length}
        searches={searches}
        loadingId={loadingId}
        onViewSearch={handleViewSearch}
      />

      <main className="flex-1 overflow-hidden">
        {tab === "search" && (
          <SearchPanel sheets={sheets} setSheets={setSheets} />
        )}
        {tab === "database" && <DatabaseView contacts={contacts} />}
        {tab === "compare" && (
          <CompareView searches={searches} contacts={contacts} />
        )}
      </main>
    </div>
  )
}
