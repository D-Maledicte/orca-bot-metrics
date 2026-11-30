// Turns scanned sessions and factory run logs into the tables the panel draws. Pure functions.
import { CATS, type Step } from './attrib'
import { botName, dayOf, total, type Run, type Session, type Tok } from './collect'

export type Totals = {
  total: number
  fresh: number
  out: number
  sessions: number
  calls: number
  noreplySessions: number
  noreplyTokens: number
}
/** Tokens by category (attrib.ts CATS). */
export type Cats = Record<string, number>
export type Group = { key: string; total: number; fresh: number; out: number; sessions: number; calls: number; noreply: number; noreplyTokens: number; avg: number; cats: Cats }
export type TopSession = { id: string; bot: string; kind: string; project: string; model: string; total: number; calls: number; start: number; noreply: boolean; pr: number; startup: number; cats: Cats }
export type Flow = {
  project: string
  opened: number
  merged: number
  reviewPass: number
  reviewChanges: number
  prsReviewed: number
  prsSentBack: number
  qaChanges: number
  escalated: number
  carried: number
  reReview: number
  needsHuman: number
  stale: number
  dispatched: number
  leadMedianH: number | null
  tokensPerMerged: number | null
}
export type PrCost = { key: string; project: string; pr: number; total: number; sessions: number; sentBack: number; state: string; exact: boolean; cats: Cats }
export type KeyRow = { key: string; fresh: number; total: number }
export type CatRow = { cat: string; fresh: number; total: number; keys: KeyRow[] }
/** A way to spend fewer tokens, with what it costs now and a rough saving. */
export type Insight = { id: string; title: string; detail: string; now: number; save: number; cat: string; key?: string }
export type Where = {
  total: number
  calls: number
  sessions: number
  /** Average context size of a run's first call. */
  startupAvg: number
  /** Share of all tokens that were a re-read of something already in the context. */
  rereadShare: number
  compactions: number
  cats: CatRow[]
  files: KeyRow[]
  startupByBot: { key: string; avg: number; sessions: number }[]
  insights: Insight[]
  filter: Filter
}
/** Tokens and calls over time, from each run's per-call series. `step` is the bucket size in ms. */
export type Series = { step: number; from: number; tokens: number[]; calls: number[]; lastCall: number; live: number }
export type Filter = { bot?: string; kind?: string; project?: string }
export type SessionDetail = {
  id: string
  bot: string
  kind: string
  project: string
  model: string
  prov: string
  total: number
  calls: number
  start: number
  end: number
  noreply: boolean
  pr: number
  startup: number
  compactions: number
  cats: Cats
  keys: { cat: string; key: string; fresh: number; total: number }[]
  steps: Step[]
  stepsCut: boolean
}
export type Marker = { day: string; label: string }
export type Summary = {
  generatedAt: number
  days: number
  from: string
  to: string
  totals: Totals
  prev: Totals
  byBot: Group[]
  byKind: Group[]
  byModel: Group[]
  byDay: Group[]
  top: TopSession[]
  flows: Flow[]
  prs: PrCost[]
  where: Where
  series: Series
  cats: readonly string[]
  markers: Marker[]
  scan: { files: number; reused: number; ms: number } | null
  scanning: boolean
}

const KIND_LABEL: Record<string, string> = {
  'station:builder-opus': 'Build (Opus)',
  'station:builder-sonnet': 'Build (Sonnet)',
  'station:reviewer': 'Review',
  'station:qa': 'QA',
  'station:shipper': 'Ship',
  'station:improver': 'Improver',
  'station:medic': 'Medic',
  'station:jared': 'Marketing',
  'station:architect': 'Architect',
  'station:navigator': 'Navigator',
  'station:security': 'Security',
  'station:nhip': 'Nhịp alarm',
  chat: 'Chat / handoff'
}
export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? kind.replace(/^station:/, '')
}

type Slice = { tok: Tok; model: string }
/** A session's tokens inside [fromDay, toDay], and the model that did most of them. */
function slice(s: Session, fromDay: string, toDay: string): Slice | null {
  const tok: Tok = { inp: 0, cw: 0, cr: 0, out: 0, calls: 0 }
  const perModel = new Map<string, number>()
  for (const r of s.rows) {
    if (r.day < fromDay || r.day > toDay) continue
    tok.inp += r.inp
    tok.cw += r.cw
    tok.cr += r.cr
    tok.out += r.out
    tok.calls += r.calls
    perModel.set(r.model, (perModel.get(r.model) ?? 0) + total(r))
  }
  if (!tok.calls) return null
  let model = ''
  let best = -1
  for (const [m, v] of perModel) if (v > best) ((model = m), (best = v))
  return { tok, model }
}

function emptyTotals(): Totals {
  return { total: 0, fresh: 0, out: 0, sessions: 0, calls: 0, noreplySessions: 0, noreplyTokens: 0 }
}
function totalsOf(sessions: Session[], fromDay: string, toDay: string): Totals {
  const t = emptyTotals()
  for (const s of sessions) {
    const sl = slice(s, fromDay, toDay)
    if (!sl) continue
    const all = total(sl.tok)
    t.total += all
    t.fresh += sl.tok.inp + sl.tok.cw + sl.tok.out
    t.out += sl.tok.out
    t.calls += sl.tok.calls
    t.sessions += 1
    if (s.noreply) {
      t.noreplySessions += 1
      t.noreplyTokens += all
    }
  }
  return t
}

function group(map: Map<string, Group>, key: string, tok: Tok, noreply: boolean, countSession: boolean, cats?: Cats): void {
  let g = map.get(key)
  if (!g) map.set(key, (g = { key, total: 0, fresh: 0, out: 0, sessions: 0, calls: 0, noreply: 0, noreplyTokens: 0, avg: 0, cats: {} }))
  if (cats) addCats(g.cats, cats)
  const all = total(tok)
  g.total += all
  g.fresh += tok.inp + tok.cw + tok.out
  g.out += tok.out
  g.calls += tok.calls
  if (countSession) {
    g.sessions += 1
    if (noreply) g.noreply += 1
  }
  if (noreply) g.noreplyTokens += all
}
function finish(map: Map<string, Group>, byKey = false): Group[] {
  const list = [...map.values()]
  for (const g of list) g.avg = g.sessions ? Math.round(g.total / g.sessions) : 0
  return byKey ? list.sort((a, b) => (a.key < b.key ? -1 : 1)) : list.sort((a, b) => b.total - a.total)
}

function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function flowOf(project: string, runs: Run[], fromMs: number, toMs: number, tokensByPr: Map<number, number>): Flow {
  const f: Flow = {
    project, opened: 0, merged: 0, reviewPass: 0, reviewChanges: 0, prsReviewed: 0, prsSentBack: 0, qaChanges: 0,
    escalated: 0, carried: 0, reReview: 0, needsHuman: 0, stale: 0, dispatched: 0, leadMedianH: null, tokensPerMerged: null
  }
  const first = new Map<string, number>()
  const reviewed = new Set<string>()
  const sentBack = new Set<string>()
  const passes = new Map<string, number>()
  const leads: number[] = []
  let mergedTokens = 0
  let mergedWithTokens = 0
  for (const r of runs) {
    const ms = Date.parse(r.time)
    if (r.ref.startsWith('pr#') && !first.has(r.ref)) first.set(r.ref, ms)
    if (ms < fromMs || ms > toMs) continue
    const res = r.result
    if (res === 'opened') f.opened++
    else if (r.station === 'shipper' && res === 'merged') {
      f.merged++
      const start = first.get(r.ref)
      if (start) leads.push((ms - start) / 3_600_000)
      const t = tokensByPr.get(Number(r.ref.slice(3)))
      if (t) ((mergedTokens += t), mergedWithTokens++)
    } else if (r.station === 'review' && res === 'pass') {
      f.reviewPass++
      reviewed.add(r.ref)
      passes.set(r.ref, (passes.get(r.ref) ?? 0) + 1)
    } else if (r.station === 'review' && res === 'changes') {
      f.reviewChanges++
      reviewed.add(r.ref)
      sentBack.add(r.ref)
    } else if (r.station === 'qa' && (res === 'changes' || res === 'noship')) f.qaChanges++
    else if (res === 'escalated') f.escalated++
    else if (res === 'carried') f.carried++
    else if (res === 'stale') f.stale++
    else if (r.station === 'nhip' && res === 'dispatched') f.dispatched++
    if (res === 'needs-human' || res === 'needs-mouse' || res === 'stuck') f.needsHuman++
  }
  f.prsReviewed = reviewed.size
  f.prsSentBack = sentBack.size
  for (const n of passes.values()) if (n >= 2) f.reReview++
  f.leadMedianH = median(leads)
  f.tokensPerMerged = mergedWithTokens ? Math.round(mergedTokens / mergedWithTokens) : null
  return f
}


export function addCats(into: Cats, from: Cats, k = 1): void {
  for (const c in from) into[c] = (into[c] ?? 0) + from[c] * k
}
/** A session's tokens by category inside [fromDay, toDay]; `keys` also collects `cat|key` totals. */
function catsOf(s: Session, fromDay: string, toDay: string, keys?: Map<string, [number, number]>): Cats {
  const out: Cats = {}
  for (const day in s.bd) {
    if (day < fromDay || day > toDay) continue
    const d = s.bd[day]
    for (const k in d) {
      const v = d[k]
      const cat = k.slice(0, k.indexOf('|'))
      out[cat] = (out[cat] ?? 0) + v[1]
      if (keys) {
        const e = keys.get(k)
        if (e) ((e[0] += v[0]), (e[1] += v[1]))
        else keys.set(k, [v[0], v[1]])
      }
    }
  }
  return out
}
function catsDay(s: Session, day: string): Cats {
  return catsOf(s, day, day)
}
function wholeCats(s: Session): Cats {
  return catsOf(s, '0000', '9999')
}

export function matches(s: Session, f: Filter): boolean {
  if (f.bot && botName(s.bot) !== f.bot) return false
  if (f.kind && kindLabel(s.kind) !== f.kind) return false
  if (f.project && s.project !== f.project) return false
  return true
}

const M = (n: number) => (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n)))

function where(sessions: Session[], fromDay: string, toDay: string, filter: Filter): Where {
  const keys = new Map<string, [number, number]>()
  const bots = new Map<string, { sum: number; n: number }>()
  let calls = 0
  let n = 0
  let compactions = 0
  let startupSum = 0
  let noreplyTokens = 0
  let longTail = 0
  let longRuns = 0
  for (const s of sessions) {
    if (!matches(s, filter)) continue
    const before = sumOf(keys)
    catsOf(s, fromDay, toDay, keys)
    const got = sumOf(keys) - before
    if (!got) continue
    n++
    calls += s.rows.reduce((a, r) => a + (r.day >= fromDay && r.day <= toDay ? r.calls : 0), 0)
    compactions += s.compactions
    startupSum += s.startup
    const b = bots.get(botName(s.bot)) ?? { sum: 0, n: 0 }
    b.sum += s.startup
    b.n++
    bots.set(botName(s.bot), b)
    if (s.noreply) noreplyTokens += got
    // Long runs: what calls past the 60th paid above the run's start-up context.
    if (s.steps.length > 60) {
      longRuns++
      for (let i = 60; i < s.steps.length; i++) longTail += Math.max(0, s.steps[i].ctx - s.startup)
    }
  }
  const byCat = new Map<string, CatRow>()
  const files: KeyRow[] = []
  let total = 0
  let fresh = 0
  for (const [k, [f, t]] of keys) {
    const at = k.indexOf('|')
    const cat = k.slice(0, at)
    const key = k.slice(at + 1)
    let row = byCat.get(cat)
    if (!row) byCat.set(cat, (row = { cat, fresh: 0, total: 0, keys: [] }))
    row.fresh += f
    row.total += t
    row.keys.push({ key, fresh: f, total: t })
    if (cat === 'File reads') files.push({ key, fresh: f, total: t })
    total += t
    fresh += f
  }
  const cats = [...byCat.values()].sort((a, b) => b.total - a.total)
  for (const c of cats) c.keys = c.keys.sort((a, b) => b.total - a.total).slice(0, 15)
  const get = (cat: string, key?: string) => {
    const r = byCat.get(cat)
    if (!r) return 0
    return key === undefined ? r.total : r.keys.find((k) => k.key === key)?.total ?? (keys.get(cat + '|' + key)?.[1] ?? 0)
  }
  const shellSum = (pred: (k: string) => boolean) => {
    let t = 0
    for (const [k, v] of keys) if (k.startsWith('Shell output|') && pred(k.slice(13))) t += v[1]
    return t
  }
  const startupByBot = [...bots].map(([key, v]) => ({ key, avg: Math.round(v.sum / v.n), sessions: v.n })).sort((a, b) => b.avg - a.avg)
  const startupAvg = n ? Math.round(startupSum / n) : 0
  const ins: Insight[] = []
  const add = (i: Insight) => {
    if (i.save > total * 0.003) ins.push({ ...i, now: Math.round(i.now), save: Math.round(i.save) })
  }
  const startup = get('Startup context')
  if (startup) {
    const big = startupByBot[0]
    add({
      id: 'startup', cat: 'Startup context', now: startup, save: startup * 0.2,
      title: 'Trim the start-up context',
      detail: `Every call re-reads the first ${M(startupAvg)} tokens (system prompt, tool list, rules, the task)` +
        (big ? `; ${big.key} starts at ${M(big.avg)}.` : '.') + ' Cutting a fifth of it (fewer tools and MCP servers, shorter rules files) saves about this much.'
    })
  }
  const lists = get('Harness lists', 'Tool list') + get('Harness lists', 'MCP instructions') + get('Harness lists', 'Skill list')
  if (lists) add({ id: 'lists', cat: 'Harness lists', key: 'Tool list', now: lists, save: lists * 0.5, title: 'Load fewer tools mid-run', detail: 'Tool, MCP and skill lists announced during the run stay in the context. Turning off servers and skills a bot never uses halves this.' })
  const dumps = shellSum((k) => /^(sed|cat|head|tail|nl|less|bat|awk)$/.test(k))
  if (dumps) add({ id: 'dumps', cat: 'Shell output', key: 'sed', now: dumps, save: dumps * 0.5, title: 'Print less of each file', detail: 'sed/cat/head/tail output is re-read by every later call. Print only the lines needed (grep -n, then a narrow range) to roughly halve it.' })
  const gh = shellSum((k) => k.startsWith('gh'))
  if (gh) add({ id: 'gh', cat: 'Shell output', key: 'gh pr', now: gh, save: gh * 0.4, title: 'Ask GitHub for less', detail: 'gh output (PR diffs, issue bodies, comment threads) is large. --json with --jq for just the fields needed, and diffs of the changed files only, save about 40%.' })
  const topFile = files.sort((a, b) => b.total - a.total)[0]
  if (topFile && topFile.total > total * 0.005) add({ id: 'file', cat: 'File reads', key: topFile.key, now: topFile.total, save: topFile.total * 0.5, title: `Split ${topFile.key}`, detail: `${topFile.key} is the most re-read file (${M(topFile.fresh)} read, ${M(topFile.total)} paid). Reading only the section a station needs halves it.` })
  const thinking = get('Own earlier output', 'Thinking') + get('Output', 'Thinking')
  if (thinking) add({ id: 'thinking', cat: 'Own earlier output', key: 'Thinking', now: thinking, save: thinking * 0.3, title: 'Lower the thinking effort', detail: 'Thinking is written once and re-read by later calls. A lower effort setting for routine stations cuts about 30%.' })
  if (longTail) add({ id: 'long', cat: '', now: longTail, save: longTail * 0.5, title: 'Keep runs short', detail: `${longRuns} runs went past 60 calls; those later calls carried ${M(longTail)} of accumulated context. One piece of work per run, or a fresh run for the next piece, saves about half.` })
  if (noreplyTokens) add({ id: 'noreply', cat: 'Startup context', now: noreplyTokens, save: noreplyTokens * 0.9, title: 'Check for work before starting a model', detail: 'Runs that ended with NO_REPLY found no work. A script precheck that exits before the model starts saves nearly all of it.' })
  return {
    total, calls, sessions: n, startupAvg, rereadShare: total ? 1 - fresh / total : 0, compactions,
    cats, files: files.slice(0, 15), startupByBot, insights: ins.sort((a, b) => b.save - a.save), filter
  }
}
function sumOf(m: Map<string, [number, number]>): number {
  let t = 0
  for (const v of m.values()) t += v[1]
  return t
}

/** One run in full, for the replay. */
export function sessionDetail(s: Session): SessionDetail {
  const keys = new Map<string, [number, number]>()
  const cats = catsOf(s, '0000', '9999', keys)
  let model = ''
  let best = -1
  const per = new Map<string, number>()
  for (const r of s.rows) per.set(r.model, (per.get(r.model) ?? 0) + total(r))
  for (const [m, v] of per) if (v > best) ((model = m), (best = v))
  const calls = s.rows.reduce((a, r) => a + r.calls, 0)
  return {
    id: s.id, bot: botName(s.bot), kind: kindLabel(s.kind), project: s.project, model, prov: s.prov,
    total: s.rows.reduce((a, r) => a + total(r), 0), calls, start: s.t0, end: s.t1, noreply: s.noreply, pr: s.pr,
    startup: s.startup, compactions: s.compactions, cats,
    keys: [...keys].map(([k, [f, t]]) => ({ cat: k.slice(0, k.indexOf('|')), key: k.slice(k.indexOf('|') + 1), fresh: f, total: t })).sort((a, b) => b.total - a.total).slice(0, 30),
    steps: s.steps, stepsCut: s.steps.length < calls
  }
}

function series(sessions: Session[], days: number, now: number, filter: Filter): Series {
  const step = days <= 1 ? 3_600_000 : days <= 7 ? 6 * 3_600_000 : 12 * 3_600_000
  const n = Math.round((days * 86_400_000) / step)
  const end = Math.ceil(now / step) * step
  const from = end - n * step
  const tokens = new Array(n).fill(0)
  const calls = new Array(n).fill(0)
  let lastCall = 0
  let live = 0
  for (const s of sessions) {
    if (s.t1 < from || !matches(s, filter)) continue
    if (now - s.t1 < 3 * 60_000 && !s.sub) live++
    for (const st of s.steps) {
      if (st.t < from) continue
      const i = Math.min(n - 1, Math.floor((st.t - from) / step))
      tokens[i] += st.ctx + st.out
      calls[i]++
      if (st.t > lastCall) lastCall = st.t
    }
  }
  return { step, from, tokens, calls, lastCall, live }
}

export type BuildInput = {
  sessions: Session[]
  runs: Record<string, Run[]> // by project name
  days: number
  now: number
  markers: Marker[]
  scan: Summary['scan']
  scanning: boolean
  filter?: Filter
}

export function build(input: BuildInput): Summary {
  const { sessions, days, now } = input
  const toDay = dayOf(now)
  const fromDay = dayOf(now - (days - 1) * 86_400_000)
  const prevTo = dayOf(now - days * 86_400_000)
  const prevFrom = dayOf(now - (2 * days - 1) * 86_400_000)

  const byBot = new Map<string, Group>()
  const byKind = new Map<string, Group>()
  const byModel = new Map<string, Group>()
  const byDay = new Map<string, Group>()
  const top: TopSession[] = []
  // ws → PR, from run logs that record the worktree of the run (exact); else the session's own guess.
  const wsPr = new Map<string, number>()
  for (const runs of Object.values(input.runs)) {
    for (const r of runs) if (r.ws && r.ref.startsWith('pr#')) wsPr.set(r.ws, Number(r.ref.slice(3)))
  }
  const prCost = new Map<string, PrCost>()
  const tokensByProjectPr = new Map<string, Map<number, number>>()

  for (const s of sessions) {
    const sl = slice(s, fromDay, toDay)
    if (sl) {
      const all = total(sl.tok)
      const cats = catsOf(s, fromDay, toDay)
      group(byBot, botName(s.bot), sl.tok, s.noreply, true, cats)
      group(byKind, kindLabel(s.kind), sl.tok, s.noreply, true, cats)
      const seenDay = new Set<string>()
      for (const r of s.rows) {
        if (r.day < fromDay || r.day > toDay) continue
        group(byModel, r.model, r, s.noreply, false)
        group(byDay, r.day, r, s.noreply, !seenDay.has(r.day), seenDay.has(r.day) ? undefined : catsDay(s, r.day))
        seenDay.add(r.day)
      }
      const m = byModel.get(sl.model)
      if (m) m.sessions += 1
      top.push({ id: s.id, bot: botName(s.bot), kind: kindLabel(s.kind), project: s.project, model: sl.model, total: all, calls: sl.tok.calls, start: s.t0, noreply: s.noreply, pr: s.pr, startup: s.startup, cats })
    }
    // PR cost uses the whole session (a run belongs to one PR), not only the part inside the window.
    if (s.project && s.kind.startsWith('station:')) {
      const exact = wsPr.get(s.ws)
      const pr = exact ?? s.pr
      if (pr) {
        const whole = s.rows.reduce((a, r) => a + total(r), 0)
        const key = s.project + '#' + pr
        let c = prCost.get(key)
        if (!c) prCost.set(key, (c = { key, project: s.project, pr, total: 0, sessions: 0, sentBack: 0, state: '', exact: true, cats: {} }))
        c.total += whole
        addCats(c.cats, wholeCats(s))
        c.sessions += 1
        if (exact === undefined) c.exact = false
        let per = tokensByProjectPr.get(s.project)
        if (!per) tokensByProjectPr.set(s.project, (per = new Map()))
        per.set(pr, (per.get(pr) ?? 0) + whole)
      }
    }
  }

  const fromMs = now - days * 86_400_000
  const flows: Flow[] = []
  for (const [project, runs] of Object.entries(input.runs)) {
    if (!runs.length) continue
    flows.push(flowOf(project, runs, fromMs, now, tokensByProjectPr.get(project) ?? new Map()))
    for (const r of runs) {
      if (!r.ref.startsWith('pr#')) continue
      const c = prCost.get(project + '#' + r.ref.slice(3))
      if (!c) continue
      if (r.station === 'review' && r.result === 'changes') c.sentBack++
      if (r.station === 'shipper' && r.result === 'merged') c.state = 'merged'
    }
  }
  const active = new Set<string>()
  for (const [project, runs] of Object.entries(input.runs)) {
    for (const r of runs) if (Date.parse(r.time) >= fromMs && r.ref.startsWith('pr#')) active.add(project + '#' + r.ref.slice(3))
  }

  return {
    generatedAt: now,
    days,
    from: fromDay,
    to: toDay,
    totals: totalsOf(sessions, fromDay, toDay),
    prev: totalsOf(sessions, prevFrom, prevTo),
    byBot: finish(byBot),
    byKind: finish(byKind),
    byModel: finish(byModel),
    byDay: finish(byDay, true),
    top: top.sort((a, b) => b.total - a.total).slice(0, 25),
    flows,
    prs: [...prCost.values()].filter((c) => active.has(c.key)).sort((a, b) => b.total - a.total).slice(0, 30),
    where: where(sessions, fromDay, toDay, input.filter ?? {}),
    series: series(sessions, days, now, input.filter ?? {}),
    cats: CATS,
    markers: input.markers,
    scan: input.scan,
    scanning: input.scanning
  }
}
