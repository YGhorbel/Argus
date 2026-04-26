"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { useQuery } from "@tanstack/react-query"
import { createRun, getICPProfiles } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import { ArrowRight } from "lucide-react"

const EXAMPLES = [
  "Series A/B SaaS in France, 100–500 employees, PostgreSQL + CI/CD pipelines",
  "E-commerce companies in Germany, 50–200 employees, Shopify or WooCommerce",
  "Fintech startups in UK, 50–300 employees, microservices with Kubernetes",
  "HR tech companies in Europe, 100–400 employees, modern JS frameworks",
]

export default function NewRunPage() {
  const router = useRouter()
  const [hypothesis, setHypothesis] = useState("")
  const [selectedProfileId, setSelectedProfileId] = useState<number | undefined>()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data: profiles } = useQuery({ queryKey: ["icp-profiles"], queryFn: getICPProfiles })

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!hypothesis.trim()) return
    setIsSubmitting(true)
    setError(null)
    try {
      const run = await createRun(hypothesis.trim(), selectedProfileId)
      router.push(`/runs/${run.id}/challenge`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create run")
      setIsSubmitting(false)
    }
  }

  return (
    <div className="max-w-2xl mx-auto">
      <StepIndicator currentStep={1} completedSteps={[]} />

      {/* Examples */}
      <div className="mb-5">
        <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-2">
          examples — click to use
        </p>
        <div className="space-y-1.5">
          {EXAMPLES.map((ex, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setHypothesis(ex)}
              className="w-full text-left font-mono text-xs text-term-muted hover:text-term-text
                bg-term-surface hover:bg-term-s2
                border-2 border-term-border hover:border-term-b2
                px-3 py-2 transition-colors"
            >
              <span className="text-term-yellow mr-2 font-black">$</span>{ex}
            </button>
          ))}
        </div>
      </div>

      {/* Main form */}
      <div className="bg-term-surface border-2 border-term-border p-6">
        <div className="flex items-center gap-2 mb-1">
          <span className="font-mono text-[10px] font-black text-term-yellow">$</span>
          <h1 className="font-mono text-sm font-black uppercase tracking-widest text-term-text">new-run --hypothesis</h1>
        </div>
        <p className="font-mono text-[10px] text-term-muted mb-5">
          Write a targeting hypothesis. Claude will challenge and refine it.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <textarea
              value={hypothesis}
              onChange={(e) => setHypothesis(e.target.value)}
              placeholder="e.g. French SaaS companies 150–700 employees using PostgreSQL and CI/CD pipelines"
              rows={4}
              className="w-full bg-term-bg border-2 border-term-border hover:border-term-b2 focus:border-term-yellow
                text-term-text placeholder:text-term-dim font-mono text-xs font-semibold
                px-4 py-3 focus:outline-none transition-colors resize-none"
              required
            />
            <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mt-1">
              {hypothesis.length} chars
            </p>
          </div>

          <div>
            <label className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted block mb-1.5">
              --icp-profile
            </label>
            <select
              value={selectedProfileId ?? ""}
              onChange={(e) => setSelectedProfileId(e.target.value ? Number(e.target.value) : undefined)}
              className="w-full bg-term-bg border-2 border-term-border text-term-text font-mono text-xs font-semibold
                px-3 py-2 focus:outline-none focus:border-term-yellow transition-colors cursor-pointer"
            >
              <option value="">default profile</option>
              {profiles?.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.is_default ? " (default)" : ""}</option>
              ))}
            </select>
          </div>

          {error && (
            <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-3
              font-mono text-[9px] font-black uppercase tracking-widest text-term-red">
              error: {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || !hypothesis.trim()}
            className="w-full flex items-center justify-center gap-2
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-6 py-3"
          >
            {isSubmitting ? (
              <span className="animate-pulse">creating run…</span>
            ) : (
              <>start run <ArrowRight className="w-4 h-4" /></>
            )}
          </button>
        </form>
      </div>
    </div>
  )
}
