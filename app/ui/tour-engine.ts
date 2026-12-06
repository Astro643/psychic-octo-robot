// The onboarding walkthrough on /welcome: one interactive card at a time on a dimmed screen, with a black instruction
// box beside it. Plain DOM with no imports. The steps and their wording live in the page markup:
//   [data-tour-root]        the page; data-tour-user keys saved progress
//     [data-ob="..."]       the parts of the instruction box this fills in
//     [data-tour-step="id"] one step, with data-tour-title and data-tour-text
//       data-tour-task      "practice" or "quiz": Next stays off until the person has done it
//       data-tour-next      label for the Next button
//       data-tour-final     last step; its own form finishes onboarding
// Without scripts every card is shown, one under the other. Every frame the engine re-applies its state, so a form
// submission that re-renders the page does not lose the person's place.

interface Saved {
  step: string
  practice: string
  picks: string[] // quiz questions answered correctly
  wrong: string[] // "question:answer" picks that were wrong
}

const FINISHED_PRACTICE = new Set(["approved", "rejected", "cancelled"])

export function startTour(): () => void {
  let state: Saved | null = null
  let key = ""
  let shownStep = ""
  let frame = 0
  const listeners = new AbortController()

  const root = () => document.querySelector<HTMLElement>("[data-tour-root]")
  const steps = () => Array.from(document.querySelectorAll<HTMLElement>("[data-tour-step]"))
  const part = <T extends HTMLElement = HTMLElement>(selector: string) => root()?.querySelector<T>(selector) ?? null

  function load(guide: HTMLElement) {
    const wanted = `controller-tour:${guide.dataset.tourUser ?? ""}`
    if (state && wanted === key) return state
    key = wanted
    state = { step: "", practice: "plan", picks: [], wrong: [] }
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "{}") as Partial<Saved>
      Object.assign(state, saved)
      if (typeof state.step !== "string") state.step = ""
      if (typeof state.practice !== "string") state.practice = "plan"
      if (!Array.isArray(state.picks)) state.picks = []
      if (!Array.isArray(state.wrong)) state.wrong = []
    } catch {
      // storage blocked or garbled: start fresh
    }
    // A link such as /welcome#connect goes straight to that step.
    const asked = document.getElementById(location.hash.slice(1))?.dataset.tourStep
    if (asked) state.step = asked
    return state
  }
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(state))
    } catch {
      // progress just isn't remembered
    }
  }

  const setAttr = (node: Element, name: string, value: string | null) => {
    if (value === null) node.removeAttribute(name)
    else if (node.getAttribute(name) !== value) node.setAttribute(name, value)
  }
  const show = (node: Element | null, visible: boolean) => {
    if (node) setAttr(node, "hidden", visible ? null : "")
  }
  const write = (selector: string, value: string) => {
    const node = part(selector)
    if (node && node.textContent !== value) node.textContent = value
  }

  // The practice run and the quiz are server-rendered; this shows the right parts of them.
  function paintWidgets(s: Saved) {
    for (const panel of document.querySelectorAll<HTMLElement>("[data-practice-panel]")) {
      show(panel, panel.dataset.practicePanel === s.practice)
    }
    for (const question of document.querySelectorAll<HTMLElement>("[data-question]")) {
      const id = question.dataset.question ?? ""
      const solved = s.picks.includes(id)
      setAttr(question, "data-solved", solved ? "true" : null)
      for (const option of question.querySelectorAll<HTMLElement>("[data-answer]")) {
        const right = option.dataset.answer === "right"
        const result = right && solved ? "right" : !right && s.wrong.includes(`${id}:${option.dataset.answer}`) ? "wrong" : null
        setAttr(option, "data-result", result)
        setAttr(option, "aria-pressed", result ? "true" : "false")
      }
    }
  }

  function taskDone(step: HTMLElement, s: Saved) {
    if (step.dataset.tourTask === "practice") return FINISHED_PRACTICE.has(s.practice)
    if (step.dataset.tourTask === "quiz") {
      return Array.from(step.querySelectorAll<HTMLElement>("[data-question]")).every((q) => s.picks.includes(q.dataset.question ?? ""))
    }
    return true
  }

  function paint() {
    const guide = root()
    if (!guide) return
    const s = load(guide)
    const all = steps()
    const index = Math.max(0, all.findIndex((step) => step.dataset.tourStep === s.step))
    const target = all[index]
    if (!target) return
    s.step = target.dataset.tourStep ?? ""
    setAttr(guide, "data-ready", "true")
    for (const step of all) show(step, step === target)
    paintWidgets(s)
    for (const item of guide.querySelectorAll<HTMLElement>("[data-ob-step]")) {
      const at = all.findIndex((step) => step.dataset.tourStep === item.dataset.obStep)
      setAttr(item, "data-state", at < index ? "past" : at === index ? "current" : "next")
      setAttr(item, "aria-current", at === index ? "step" : null)
    }

    const done = taskDone(target, s)
    const final = target.hasAttribute("data-tour-final")
    const hint = !target.dataset.tourTask ? "" : done ? "✓ Done. Press Next." : "Try it to continue."
    write('[data-ob="count"]', `Step ${index + 1} of ${all.length}`)
    write('[data-ob="title"]', target.dataset.tourTitle ?? "")
    write('[data-ob="text"]', target.dataset.tourText ?? "")
    write('[data-ob="hint"]', hint)
    write('[data-tour-act="next"]', done ? (target.dataset.tourNext ?? "Next") : "Next")
    show(part('[data-ob="hint"]'), Boolean(hint))
    show(part('[data-tour-act="next"]'), !final)
    show(part('[data-tour-act="skip"]'), !done && !final)
    const back = part<HTMLButtonElement>('[data-tour-act="back"]')
    if (back) back.disabled = index === 0
    const next = part<HTMLButtonElement>('[data-tour-act="next"]')
    if (next) next.disabled = !done
    const bar = part('[data-ob="bar"]')
    if (bar) bar.style.width = `${((index + 1) / all.length) * 100}%`

    if (shownStep !== s.step) {
      shownStep = s.step
      scrollTo({ top: 0 })
      part('[data-ob="title"]')?.focus({ preventScroll: true })
      save()
    }
  }

  function tick() {
    frame = requestAnimationFrame(tick)
    paint()
  }

  function go(offset: number) {
    if (!state) return
    const all = steps()
    const index = all.findIndex((step) => step.dataset.tourStep === state?.step)
    const target = all[Math.min(all.length - 1, Math.max(0, index + offset))]
    if (target) state.step = target.dataset.tourStep ?? ""
    save()
    paint()
  }

  function onClick(event: MouseEvent) {
    const guide = root()
    if (!guide || !(event.target instanceof Element)) return
    const hit = event.target.closest<HTMLElement>("[data-tour-act],[data-practice-act],[data-answer]")
    if (!hit) return
    const s = load(guide)
    const { tourAct, practiceAct, answer } = hit.dataset
    if (tourAct === "next" || tourAct === "skip") return go(1)
    if (tourAct === "back") return go(-1)
    if (practiceAct) s.practice = practiceAct
    else if (answer) {
      const id = hit.closest<HTMLElement>("[data-question]")?.dataset.question ?? ""
      const list = answer === "right" ? s.picks : s.wrong
      const entry = answer === "right" ? id : `${id}:${answer}`
      if (!list.includes(entry)) list.push(entry)
    }
    save()
    paint()
    // The button just pressed may have been replaced; keep keyboard users inside the card.
    if (practiceAct) document.querySelector<HTMLElement>("[data-practice-panel]:not([hidden]) button")?.focus()
  }

  document.addEventListener("click", onClick, { signal: listeners.signal })
  // Finishing or skipping forgets the progress, so a later visit starts from the first step.
  document.addEventListener(
    "submit",
    (event) => {
      if (!(event.target instanceof Element) || !event.target.matches("[data-tour-final]")) return
      try {
        sessionStorage.removeItem(key)
      } catch {
        // nothing was saved
      }
    },
    { capture: true, signal: listeners.signal },
  )

  tick()
  return () => {
    cancelAnimationFrame(frame)
    listeners.abort()
  }
}
