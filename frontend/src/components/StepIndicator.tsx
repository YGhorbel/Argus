"use client"

const STEPS = [
  { label: "hypothesis", num: 1 },
  { label: "challenge",  num: 2 },
  { label: "search",     num: 3 },
  { label: "dedup",      num: 4 },
  { label: "score",      num: 5 },
  { label: "export",     num: 6 },
]

interface StepIndicatorProps {
  currentStep: number
  completedSteps?: number[]
}

export default function StepIndicator({ currentStep, completedSteps = [] }: StepIndicatorProps) {
  return (
    <div className="flex items-start justify-center gap-0 mb-8 overflow-x-auto pb-1">
      {STEPS.map((step, idx) => {
        const done    = completedSteps.includes(step.num)
        const current = currentStep === step.num

        return (
          <div key={step.num} className="flex items-start">
            {/* Step node — square */}
            <div className="flex flex-col items-center gap-1.5 min-w-[64px]">
              <div className={`
                font-mono text-[10px] font-black w-6 h-6 flex items-center justify-center
                border-2 transition-colors shrink-0
                ${done    ? "border-term-green  text-term-green  bg-term-green/10" :
                  current ? "border-term-yellow text-term-yellow bg-term-yellow/10" :
                             "border-term-dim   text-term-dim"}
              `}>
                {done ? "✓" : step.num}
              </div>
              <span className={`font-mono text-[9px] font-black uppercase tracking-widest whitespace-nowrap transition-colors
                ${done    ? "text-term-green" :
                  current ? "text-term-yellow" :
                             "text-term-dim"}
              `}>
                {step.label}
              </span>
            </div>

            {/* Connector */}
            {idx < STEPS.length - 1 && (
              <div className={`
                h-px w-8 sm:w-12 mt-3 mx-0.5 transition-colors shrink-0
                ${completedSteps.includes(step.num) ? "bg-term-green/40" : "bg-term-border"}
              `} />
            )}
          </div>
        )
      })}
    </div>
  )
}
