"use client"

import { useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getRun, scoreRun, getCompanies, getICPProfiles, generateICPProfile, Company, ICPProfile } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import { ArrowRight, ChevronDown, ChevronRight as ChevronR, X } from "lucide-react"

// ── Tier badge ────────────────────────────────────────────────────────────────

function TierChip({ tier }: { tier: string | null }) {
  const t = tier || "D"
  const color = t === "A" ? "border-term-green/40 bg-term-green/10 text-term-green"
              : t === "B" ? "border-term-blue/40  bg-term-blue/10  text-term-blue"
              : t === "C" ? "border-term-amber/40 bg-term-amber/10 text-term-amber"
              :              "border-term-dim/40                   text-term-dim"
  return (
    <span className={`inline-flex items-center h-5 px-2 border
      font-mono text-[10px] font-black uppercase tracking-widest leading-none ${color}`}>
      {t}
    </span>
  )
}

// ── Score breakdown ───────────────────────────────────────────────────────────

function ScoreBreakdown({ breakdown }: { breakdown: Record<string, number> }) {
  const entries = Object.entries(breakdown).sort((a, b) => b[1] - a[1])
  const max = entries[0]?.[1] || 1
  return (
    <div className="px-5 py-3 bg-term-bg border-t-2 border-term-border">
      <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-2">
        // score breakdown
      </p>
      <div className="space-y-1.5">
        {entries.map(([key, pts]) => (
          <div key={key} className="flex items-center gap-2">
            <span className="font-mono text-[10px] text-term-muted w-32 shrink-0 truncate">{key}</span>
            <div className="flex-1 bg-term-border h-1">
              <div className="bg-term-yellow h-1 transition-all" style={{ width: `${Math.min(100, (pts / max) * 100)}%` }} />
            </div>
            <span className="font-mono text-[10px] font-black tabular-nums text-term-text w-5 text-right shrink-0">{pts}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Company row ───────────────────────────────────────────────────────────────

function CompanyRow({ company }: { company: Company }) {
  const [expanded, setExpanded] = useState(false)
  return (
    <>
      <tr
        onClick={() => setExpanded(!expanded)}
        className={`border-b border-term-border/50 hover:bg-term-s2 transition-colors cursor-pointer ${company.disqualified ? "opacity-40" : ""}`}
      >
        <td className="px-4 py-2.5"><TierChip tier={company.icp_tier} /></td>
        <td className="px-4 py-2.5 text-sm text-term-text font-semibold">{company.name}</td>
        <td className="px-4 py-2.5 font-mono text-xs text-term-muted">{company.domain || "—"}</td>
        <td className="px-4 py-2.5 font-mono text-sm font-black tabular-nums text-term-text">{company.icp_score ?? "—"}</td>
        <td className="px-4 py-2.5 font-mono text-xs text-term-muted tabular-nums">{company.employee_count || "—"}</td>
        <td className="px-4 py-2.5">
          <div className="flex gap-1 flex-wrap">
            {(company.technologies || []).slice(0, 3).map(t => (
              <span key={t} className="font-mono text-[9px] font-black uppercase tracking-widest text-term-blue bg-term-blue/10 border border-term-blue/20 px-1.5 py-0.5">{t}</span>
            ))}
            {(company.technologies || []).length > 3 && (
              <span className="font-mono text-[9px] text-term-dim">+{(company.technologies || []).length - 3}</span>
            )}
          </div>
        </td>
        <td className="px-4 py-2.5 text-term-dim">
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronR className="w-3.5 h-3.5" />}
        </td>
      </tr>
      {expanded && company.score_breakdown && (
        <tr><td colSpan={7} className="p-0"><ScoreBreakdown breakdown={company.score_breakdown} /></td></tr>
      )}
      {expanded && company.disqualified && (
        <tr><td colSpan={7}>
          <div className="px-5 py-2 bg-term-red/10 border-t-2 border-term-red/20
            font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
            disqualified: {company.disqualification_reason}
          </div>
        </td></tr>
      )}
    </>
  )
}

// ── ICP Wizard ────────────────────────────────────────────────────────────────

const WIZARD_STEPS = [
  { label: "product",      question: "What does your product or service do?" },
  { label: "buyer",        question: "Who is your ideal buyer? (title, seniority)" },
  { label: "company size", question: "What company size is your sweet spot?" },
  { label: "technologies", question: "What technologies or signals indicate a strong fit?" },
  { label: "deal context", question: "What's your typical deal size and sales cycle?" },
]

function ICPWizard({ onComplete, onSkip }: { onComplete: (desc: string) => void; onSkip: () => void }) {
  const [step, setStep] = useState(0)
  const [answers, setAnswers] = useState(["","","","",""])

  function handleNext() {
    if (step < WIZARD_STEPS.length - 1) setStep(step + 1)
    else onComplete(WIZARD_STEPS.map((s, i) => `${s.label}: ${answers[i]}`).join("\n"))
  }

  return (
    <div className="fixed inset-0 bg-term-bg/80 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-term-surface border-2 border-term-border w-full max-w-md p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted">
              {step + 1}/{WIZARD_STEPS.length} — {WIZARD_STEPS[step].label}
            </p>
            <p className="font-mono text-sm font-black uppercase tracking-wider text-term-text mt-0.5">
              generate --icp-profile
            </p>
          </div>
          <button onClick={onSkip} className="text-term-dim hover:text-term-muted transition-colors">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress */}
        <div className="w-full bg-term-border h-0.5 mb-5">
          <div className="bg-term-yellow h-0.5 transition-all" style={{ width: `${((step + 1) / WIZARD_STEPS.length) * 100}%` }} />
        </div>

        <p className="text-sm text-term-text font-semibold mb-3">{WIZARD_STEPS[step].question}</p>
        <textarea
          value={answers[step]}
          onChange={(e) => { const n = [...answers]; n[step] = e.target.value; setAnswers(n) }}
          rows={3}
          autoFocus
          placeholder="Your answer…"
          className="w-full bg-term-bg border-2 border-term-border hover:border-term-b2 focus:border-term-yellow
            text-term-text placeholder:text-term-dim font-mono text-xs font-semibold
            px-3 py-2.5 focus:outline-none transition-colors resize-none mb-4"
        />

        <div className="flex gap-2 justify-end">
          {step > 0 && (
            <button onClick={() => setStep(step - 1)}
              className="font-mono text-[9px] font-black uppercase tracking-widest
                bg-term-s3 border-2 border-term-border text-term-muted hover:text-term-text px-4 py-2 transition-colors">
              back
            </button>
          )}
          <button
            onClick={handleNext}
            disabled={!answers[step].trim()}
            className="font-mono text-[9px] font-black uppercase tracking-widest
              btn-cta px-4 py-2"
          >
            {step < WIZARD_STEPS.length - 1 ? "next →" : "generate profile"}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function ScoringPage() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: run }      = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId) })
  const { data: profiles } = useQuery({ queryKey: ["icp-profiles"], queryFn: getICPProfiles })

  const [showWizard, setShowWizard]               = useState(false)
  const [isGenerating, setIsGenerating]           = useState(false)
  const [selectedProfileId, setSelectedProfileId] = useState<number | undefined>()
  const [isScoring, setIsScoring]                 = useState(false)
  const [scoreDone, setScoreDone]                 = useState(false)
  const [companies, setCompanies]                 = useState<Company[]>([])
  const [showKnown, setShowKnown]                 = useState(false)
  const [error, setError]                         = useState<string | null>(null)

  useEffect(() => {
    if (profiles !== undefined && profiles.length === 0 && !showWizard) setShowWizard(true)
    if (profiles?.length && !selectedProfileId) {
      const def = profiles.find((p: ICPProfile) => p.is_default) || profiles[0]
      setSelectedProfileId(def.id)
    }
  }, [profiles])

  useEffect(() => {
    if (!run) return
    if (["scored","exported"].includes(run.status) && !scoreDone) { setScoreDone(true); loadCompanies(showKnown) }
    if (run.status === "deduped" && !isScoring && !scoreDone) handleScore()
  }, [run])

  async function loadCompanies(includeKnown: boolean) {
    const data = await getCompanies(runId, includeKnown); setCompanies(data)
  }

  async function handleScore() {
    setIsScoring(true); setError(null)
    try {
      await scoreRun(runId, selectedProfileId); setScoreDone(true)
      queryClient.invalidateQueries({ queryKey: ["run", runId] })
      await loadCompanies(showKnown)
    } catch (err) { setError(err instanceof Error ? err.message : "Scoring failed") }
    finally { setIsScoring(false) }
  }

  async function handleWizardComplete(description: string) {
    setShowWizard(false); setIsGenerating(true)
    try { await generateICPProfile(description); await queryClient.invalidateQueries({ queryKey: ["icp-profiles"] }) }
    catch (err) { setError(err instanceof Error ? err.message : "Failed to generate profile") }
    finally { setIsGenerating(false) }
  }

  const qualified    = companies.filter(c => !c.disqualified)
  const disqualified = companies.filter(c => c.disqualified)
  const netNew       = companies.filter(c => c.dedup_status !== "already_known")
  const tierCounts   = { A: 0, B: 0, C: 0, D: 0 }
  netNew.forEach(c => { const t = c.icp_tier || "D"; if (t in tierCounts) tierCounts[t as keyof typeof tierCounts]++ })

  const completedSteps = ["scored","exported"].includes(run?.status || "") ? [1,2,3,4] : []

  return (
    <div className="max-w-5xl mx-auto">
      {showWizard && <ICPWizard onComplete={handleWizardComplete} onSkip={() => setShowWizard(false)} />}
      <StepIndicator currentStep={5} completedSteps={completedSteps} />

      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div className="flex items-center gap-3">
          <span className="font-mono text-sm font-black uppercase tracking-wider text-term-text">score --icp</span>
          {profiles && profiles.length > 0 && (
            <select
              value={selectedProfileId ?? ""}
              onChange={(e) => setSelectedProfileId(e.target.value ? Number(e.target.value) : undefined)}
              className="bg-term-s3 border-2 border-term-border text-term-muted font-mono text-[10px] font-black uppercase tracking-widest
                px-2 py-1 focus:outline-none focus:border-term-yellow transition-colors cursor-pointer"
            >
              {profiles.map((p: ICPProfile) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          )}
          {isGenerating && (
            <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted animate-pulse">
              generating profile…
            </span>
          )}
        </div>
        <button
          onClick={() => router.push(`/runs/${runId}/export`)}
          disabled={!scoreDone}
          className="flex items-center gap-2
            font-mono text-[10px] font-black uppercase tracking-widest
            btn-cta px-4 py-2"
        >
          export <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {isScoring && (
        <div className="bg-term-surface border-2 border-term-border p-8 text-center mb-4">
          <p className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">
            scoring companies against icp profile…
          </p>
        </div>
      )}

      {error && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-3 mb-4
          font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
          error: {error}
        </div>
      )}

      {/* Tier summary */}
      {scoreDone && (
        <div className="grid grid-cols-4 gap-3 mb-5">
          {(["A","B","C","D"] as const).map((tier) => {
            const color = tier === "A" ? "border-term-green/30 text-term-green"
                        : tier === "B" ? "border-term-blue/30  text-term-blue"
                        : tier === "C" ? "border-term-amber/30 text-term-amber"
                        :                "border-term-dim/30   text-term-dim"
            return (
              <div key={tier} className={`bg-term-surface border-2 p-4 text-center ${color}`}>
                <p className="font-mono text-2xl font-black tabular-nums">{tierCounts[tier]}</p>
                <p className="font-mono text-[9px] font-black uppercase tracking-widest mt-1">tier {tier}</p>
              </div>
            )
          })}
        </div>
      )}

      {/* Show known toggle */}
      {scoreDone && companies.length > 0 && (
        <div className="flex items-center justify-between mb-3">
          <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
            {qualified.length} companies
          </span>
          <label className="flex items-center gap-2 font-mono text-[9px] font-black uppercase tracking-widest text-term-muted cursor-pointer hover:text-term-text transition-colors">
            <input
              type="checkbox"
              checked={showKnown}
              onChange={async () => { const next = !showKnown; setShowKnown(next); await loadCompanies(next) }}
              className="accent-[#ffcb52]"
            />
            show already-known
          </label>
        </div>
      )}

      {/* Company table */}
      {scoreDone && qualified.length > 0 && (
        <div className="bg-term-surface border-2 border-term-border overflow-hidden mb-4">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b-2 border-term-border">
                  {["tier","company","domain","score","employees","technologies",""].map((h, i) => (
                    <th key={i} className="px-4 py-2.5 text-left font-mono text-[9px] font-black uppercase tracking-widest text-term-dim">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {qualified.map(c => <CompanyRow key={c.id} company={c} />)}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Disqualified */}
      {scoreDone && disqualified.length > 0 && (
        <div className="bg-term-surface border-2 border-term-border overflow-hidden">
          <div className="px-5 py-3 border-b-2 border-term-border">
            <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted">
              disqualified ({disqualified.length})
            </span>
          </div>
          {disqualified.map(c => (
            <div key={c.id} className="px-5 py-2.5 flex items-center justify-between border-b border-term-border/50 last:border-0">
              <span className="text-sm text-term-muted font-semibold">{c.name}</span>
              <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-red">{c.disqualification_reason}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
