"use client"

import { useEffect, useRef, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { getRun, challengeRun, updateRefinedHypothesis } from "@/lib/api"
import StepIndicator from "@/components/StepIndicator"
import { ArrowRight, SkipForward, Sparkles } from "lucide-react"

function parseAlternatives(text: string): string[] {
  const matches = [...text.matchAll(/##\s+Alternative\s+\d+:[^\n]*\n([\s\S]*?)(?=##\s+Alternative\s+\d+:|$)/g)]
  return matches.map((m) => m[1].trim()).filter(Boolean).slice(0, 3)
}

export default function ChallengePage() {
  const { id } = useParams<{ id: string }>()
  const runId = Number(id)
  const router = useRouter()
  const queryClient = useQueryClient()

  const { data: run, isLoading } = useQuery({ queryKey: ["run", runId], queryFn: () => getRun(runId) })

  const [streamedText, setStreamedText]     = useState("")
  const [isStreaming, setIsStreaming]        = useState(false)
  const [isDone, setIsDone]                 = useState(false)
  const [alternatives, setAlternatives]     = useState<string[]>([])
  const [selectedAlt, setSelectedAlt]       = useState<string | null>(null)
  const [isNavigating, setIsNavigating]     = useState(false)
  const [error, setError]                   = useState<string | null>(null)
  const hasStarted = useRef(false)

  useEffect(() => {
    if (run?.challenge_response && !hasStarted.current) {
      setStreamedText(run.challenge_response)
      setIsDone(true)
    }
  }, [run])

  useEffect(() => {
    if (isDone && streamedText) {
      const parsed = parseAlternatives(streamedText)
      if (parsed.length > 0) { setAlternatives(parsed); setSelectedAlt(parsed[0]) }
    }
  }, [isDone, streamedText])

  async function startChallenge() {
    if (isStreaming || hasStarted.current) return
    hasStarted.current = true
    setIsStreaming(true); setStreamedText(""); setAlternatives([]); setSelectedAlt(null); setError(null)
    try {
      const res = await challengeRun(runId)
      if (!res.body) throw new Error("No response body")
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ""
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split("\n"); buffer = lines.pop() || ""
        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const data = line.slice(6)
            if (data === "[DONE]") { setIsDone(true); setIsStreaming(false); queryClient.invalidateQueries({ queryKey: ["run", runId] }); return }
            try { setStreamedText((prev) => prev + JSON.parse(data)) } catch { /* ignore */ }
          }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Streaming failed")
      setIsStreaming(false)
    }
  }

  async function handleUseSelected() {
    if (!selectedAlt) return
    setIsNavigating(true)
    try { await updateRefinedHypothesis(runId, selectedAlt); router.push(`/runs/${runId}/search`) }
    catch { setIsNavigating(false) }
  }

  if (isLoading) return (
    <div className="flex items-center justify-center h-40">
      <span className="font-mono text-[10px] font-black uppercase tracking-widest text-term-muted animate-pulse">loading…</span>
    </div>
  )

  const completedSteps = run?.status !== "draft" ? [1] : []

  return (
    <div className="max-w-2xl mx-auto">
      <StepIndicator currentStep={2} completedSteps={completedSteps} />

      {/* Original hypothesis */}
      <div className="bg-term-surface border-2 border-term-border px-5 py-4 mb-4">
        <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-1.5">
          // hypothesis
        </p>
        <p className="text-sm text-term-text font-semibold leading-relaxed">{run?.hypothesis}</p>
      </div>

      {/* Trigger */}
      {!isStreaming && !isDone && (
        <div className="bg-term-surface border-2 border-term-border p-8 text-center">
          <Sparkles className="w-8 h-8 text-term-muted mx-auto mb-4" />
          <p className="font-mono text-sm font-black uppercase tracking-widest text-term-text mb-1">challenge --with-claude</p>
          <p className="font-mono text-[10px] text-term-muted mb-6">
            Identifies weaknesses and produces 3 sharper alternatives.
          </p>
          <button
            onClick={startChallenge}
            className="inline-flex items-center gap-2
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-5 py-2.5"
          >
            <Sparkles className="w-4 h-4" />
            run challenge
          </button>
        </div>
      )}

      {/* Streaming output */}
      {(isStreaming || (isDone && alternatives.length === 0)) && (
        <div className="bg-term-surface border-2 border-term-border p-5 mb-4">
          <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-3">
            // analysis
          </p>
          {isStreaming && !streamedText ? (
            <div className="flex items-center gap-2.5">
              <span className="inline-flex gap-0.5">
                {[0,1,2].map(i => (
                  <span key={i} className="w-1 h-1 bg-term-yellow rounded-full animate-bounce"
                    style={{ animationDelay: `${i * 120}ms` }} />
                ))}
              </span>
              <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-muted animate-pulse">
                connecting to model…
              </span>
            </div>
          ) : (
            <div className="font-mono text-xs text-term-text leading-relaxed whitespace-pre-wrap">
              {streamedText}
              {isStreaming && <span className="inline-block w-2 h-4 bg-term-yellow ml-0.5 animate-pulse align-text-bottom" />}
            </div>
          )}
        </div>
      )}

      {/* Alternatives */}
      {isDone && alternatives.length > 0 && (
        <>
          {(() => {
            const challenge = streamedText.split(/##\s+Alternative\s+\d+:/)[0].trim()
            return challenge ? (
              <div className="bg-term-surface border-2 border-term-border p-5 mb-4">
                <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-3">
                  // challenge output
                </p>
                <div className="font-mono text-xs text-term-text whitespace-pre-wrap leading-relaxed">{challenge}</div>
              </div>
            ) : null
          })()}

          <div className="mb-5">
            <p className="font-mono text-[9px] font-black uppercase tracking-widest text-term-dim mb-2">
              // select hypothesis to proceed
            </p>
            <div className="space-y-2">
              {alternatives.map((alt, i) => (
                <div
                  key={i}
                  onClick={() => setSelectedAlt(alt)}
                  className={`border-2 px-4 py-3 cursor-pointer transition-colors ${
                    selectedAlt === alt
                      ? "border-term-yellow bg-term-yellow/5"
                      : "border-term-border bg-term-surface hover:border-term-b2"
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className={`font-mono text-[9px] font-black uppercase tracking-widest ${selectedAlt === alt ? "text-term-yellow" : "text-term-dim"}`}>
                      [{i + 1}]
                    </span>
                    {selectedAlt === alt && (
                      <span className="font-mono text-[9px] font-black uppercase tracking-widest text-term-yellow">selected</span>
                    )}
                  </div>
                  <p className="text-sm text-term-text font-semibold leading-relaxed">{alt}</p>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {error && (
        <div className="bg-term-red/10 border-2 border-term-red/30 px-4 py-3
          font-mono text-[9px] font-black uppercase tracking-widest text-term-red mb-4">
          error: {error}
        </div>
      )}

      {(isDone || run?.challenge_response) && (
        <div className="flex gap-2">
          <button
            onClick={handleUseSelected}
            disabled={!selectedAlt || isNavigating}
            className="flex-1 flex items-center justify-center gap-2
              font-mono text-[10px] font-black uppercase tracking-widest
              btn-cta px-5 py-2.5"
          >
            {isNavigating
              ? <span className="animate-pulse">navigating…</span>
              : <><span>use selected</span><ArrowRight className="w-4 h-4" /></>
            }
          </button>
          <button
            onClick={() => router.push(`/runs/${runId}/search`)}
            className="flex items-center gap-2
              font-mono text-[9px] font-black uppercase tracking-widest
              bg-term-s3 hover:bg-term-b2 border-2 border-term-border
              text-term-muted hover:text-term-text px-4 py-2.5 transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5" />
            skip
          </button>
        </div>
      )}
    </div>
  )
}
