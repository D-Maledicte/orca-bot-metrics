// Where each token went. Every model call re-reads its whole context, so a call's cost is split over
// what that context is made of: the start-up context (system prompt, tool list, rules), each block
// added since (a tool's output, a prompt, a harness list) and the model's own earlier output.
//
// Per call: the measured growth of the context since the previous call is shared out over what was
// added in between (the previous call's own output first, then the new blocks by size). A block
// then stays in the context and is paid again by every later call, until a compaction (the context
// shrinks by more than COMPACT_DROP) replaces everything with a summary. Each call's cost is spread
// over the blocks in proportion, so the parts always add up to the measured total.
//
// Only category names and short keys (a tool name, a command word, a file's base name) are kept.

export const CATS = [
  'Startup context',
  'Shell output',
  'Harness lists',
  'Own earlier output',
  'Prompts',
  'File reads',
  'Compacted summary',
  'Output',
  'Search',
  'Edits',
  'Subagents',
  'Skills',
  'Web',
  'Tool loading',
  'MCP tools',
  'Other tools',
  'Unexplained growth'
] as const
export type Cat = (typeof CATS)[number]
const CAT_INDEX = new Map<string, number>(CATS.map((c, i) => [c, i]))

const COMPACT_DROP = 2000
const MAX_STEPS = 1500
// A cold resume: the call came after a pause of at least COLD_GAP_MS (the shortest prompt cache lifetime, 5 minutes)
// and had to write most of the context it already had to the cache again. Writing it again, not the pause alone, is
// the evidence, so a run on the 1-hour cache that pauses for 10 minutes is not marked: its context is still read.
export const COLD_GAP_MS = 5 * 60_000
export const COLD_SHARE = 0.5
export const COLD_MIN = 2000

/** A tool's category from its name (Claude Code tool names; Codex shell calls count as Bash). */
export function toolCat(name: string): Cat {
  switch (name) {
    case 'Bash':
    case 'exec':
    case 'exec_command':
    case 'shell':
      return 'Shell output'
    case 'Read':
      return 'File reads'
    case 'Grep':
    case 'Glob':
      return 'Search'
    case 'Edit':
    case 'Write':
    case 'NotebookEdit':
    case 'apply_patch':
      return 'Edits'
    case 'Agent':
    case 'Task':
      return 'Subagents'
    case 'Skill':
      return 'Skills'
    case 'WebFetch':
    case 'WebSearch':
      return 'Web'
    case 'ToolSearch':
      return 'Tool loading'
  }
  return name.startsWith('mcp__') ? 'MCP tools' : 'Other tools'
}

/** The short key of a tool call inside its category. */
export function toolKey(name: string, input: any): string {
  if (name === 'Bash' || name === 'exec' || name === 'exec_command' || name === 'shell') return commandWord(String(input?.command ?? input?.cmd ?? ''))
  if (name === 'Read') return baseName(String(input?.file_path ?? '')) || 'Read'
  if (name.startsWith('mcp__')) return name.split('__')[1] || name
  return name.slice(0, 40)
}

/** The command of a shell line: `cd x && sed -n …` → `sed`, `gh pr diff 7` → `gh pr`; anything odd → `script`. */
export function commandWord(cmd: string): string {
  let s = cmd.trim()
  for (let guard = 0; guard < 5; guard++) {
    s = s.replace(/^(\w+=\S*\s+)+/, '') // FOO=1 cmd
    if (!/^cd(\s|$)/.test(s)) break
    const m = /&&|;|\n/.exec(s)
    if (!m) return 'cd'
    s = s.slice(m.index + m[0].length).trim()
  }
  const words = s.split(/[\s;&|<>()]+/)
  const w = (words[0] ?? '').split('/').pop() ?? ''
  if (!/^[a-z][\w.-]*$/.test(w)) return 'script'
  if (SUBCOMMANDS.has(w)) {
    let i = 1
    while (words[i] && words[i].startsWith('-')) i += words[i] === '-C' || words[i] === '-R' ? 2 : 1
    const sub = words[i] ?? ''
    if (/^[a-z][\w-]*$/.test(sub)) return (w + ' ' + sub).slice(0, 24)
  }
  return w.slice(0, 24)
}
const SUBCOMMANDS = new Set(['gh', 'git', 'npm', 'npx', 'cargo', 'orca', 'docker', 'bun', 'pnpm', 'yarn', 'wrangler'])

export function baseName(p: string): string {
  const b = p.split('/').pop() ?? ''
  return b.slice(0, 60)
}

/** Characters of a message content (string or blocks); an image counts as 6000. */
export function chars(c: unknown): number {
  if (typeof c === 'string') return c.length
  if (!Array.isArray(c)) return 0
  let n = 0
  for (const x of c) {
    if (!x || typeof x !== 'object') continue
    const b = x as any
    if (typeof b.text === 'string') n += b.text.length
    if (b.type === 'image' || b.type === 'input_image') n += 6000
  }
  return n
}

export type Own = { 'Tool calls': number; Thinking: number; Replies: number }
export function emptyOwn(): Own {
  return { 'Tool calls': 0, Thinking: 0, Replies: 0 }
}

/**
 * One model call in the replay: context size, output, and the blocks that call added. `cold` is set on a cold resume:
 * the tokens of the earlier context that this call wrote to the cache again (see COLD_GAP_MS).
 */
export type Step = { t: number; ctx: number; out: number; seg?: 1; cold?: number; add: [number, string, number][] }
/** Per day: `cat|key` → [first read, total]. */
export type Breakdown = Record<string, Record<string, [number, number]>>

type Item = { cat: Cat; key: string; size: number }
type Call = { ms: number; ctx: number; out: number; cached: number; own: Own; add: Item[] }

/**
 * Tokens of the earlier context that a call wrote again after a pause, or 0. `cached` is the part of the call's context
 * read from the cache; what was not read and is not new since the previous call was in the context already.
 */
export function coldRewrite(prev: { ms: number; ctx: number }, cur: { ms: number; ctx: number; cached: number }): number {
  if (cur.ms - prev.ms < COLD_GAP_MS) return 0
  const again = cur.ctx - cur.cached - Math.max(0, cur.ctx - prev.ctx)
  return again >= COLD_MIN && again >= prev.ctx * COLD_SHARE ? again : 0
}

export class Attributor {
  private pending: Item[] = []
  private calls: Call[] = []

  /** Something entered the context after the last call (a tool output, a prompt, a list). */
  add(cat: Cat, key: string, size: number): void {
    if (size > 0) this.pending.push({ cat, key, size })
  }
  /** A model call. The blocks added since the previous call are its additions. `cached`: the part read from the cache. */
  call(ms: number, ctx: number, out: number, own: Own, cached: number = ctx): void {
    this.calls.push({ ms, ctx, out, cached, own, add: this.pending })
    this.pending = []
  }
  /** The last call's output grew (Claude writes a reply in several lines). */
  touchLast(out: number, own: Partial<Own>): void {
    const c = this.calls[this.calls.length - 1]
    if (!c) return
    c.out = Math.max(c.out, out)
    for (const k of Object.keys(own) as (keyof Own)[]) c.own[k] += own[k] ?? 0
  }
  get size(): number {
    return this.calls.length
  }

  finish(dayOf: (ms: number) => string): { bd: Breakdown; steps: Step[]; startup: number; compactions: number } {
    const bd: Breakdown = {}
    const steps: Step[] = []
    const put = (day: string, key: string, fresh: number, tot: number) => {
      const d = (bd[day] ??= {})
      const v = (d[key] ??= [0, 0])
      v[0] += fresh
      v[1] += tot
    }
    let comp = new Map<string, number>()
    let compactions = 0
    const calls = this.calls
    for (let i = 0; i < calls.length; i++) {
      const cl = calls[i]
      const day = dayOf(cl.ms)
      const added = new Map<string, number>()
      let seg = false
      if (i === 0 || cl.ctx < calls[i - 1].ctx - COMPACT_DROP) {
        seg = true
        if (i > 0) compactions++
        comp = new Map()
        added.set(i === 0 ? 'Startup context|context' : 'Compacted summary|summary', cl.ctx)
      } else {
        const p = calls[i - 1]
        const delta = Math.max(cl.ctx - p.ctx, 0)
        const own = Math.min(p.out, delta)
        const ps = p.own['Tool calls'] + p.own.Thinking + p.own.Replies
        if (own > 0) {
          if (ps) for (const k of ['Tool calls', 'Thinking', 'Replies'] as const) {
            if (p.own[k]) bump(added, 'Own earlier output|' + k, (own * p.own[k]) / ps)
          }
          else bump(added, 'Own earlier output|Replies', own)
        }
        const room = delta - own
        const tot = cl.add.reduce((a, x) => a + x.size, 0)
        if (room > 0) {
          if (tot) for (const x of cl.add) bump(added, x.cat + '|' + x.key, (room * x.size) / tot)
          else bump(added, 'Unexplained growth|-', room)
        }
      }
      for (const [k, v] of added) bump(comp, k, v)
      // This call pays for its whole context, spread over what the context holds now.
      let sum = 0
      for (const v of comp.values()) sum += v
      const scale = sum > 0 ? cl.ctx / sum : 0
      for (const [k, v] of comp) put(day, k, (added.get(k) ?? 0) * scale, v * scale)
      // Its own output.
      const os = cl.own['Tool calls'] + cl.own.Thinking + cl.own.Replies
      if (cl.out > 0) {
        if (os) for (const k of ['Tool calls', 'Thinking', 'Replies'] as const) {
          if (cl.own[k]) put(day, 'Output|' + k, (cl.out * cl.own[k]) / os, (cl.out * cl.own[k]) / os)
        }
        else put(day, 'Output|Replies', cl.out, cl.out)
      }
      if (steps.length < MAX_STEPS) {
        const add: [number, string, number][] = []
        for (const [k, v] of added) {
          const at = k.indexOf('|')
          const r = Math.round(v * scale)
          if (r > 0) add.push([CAT_INDEX.get(k.slice(0, at)) ?? 15, k.slice(at + 1), r])
        }
        add.sort((a, b) => b[2] - a[2])
        const s: Step = { t: cl.ms, ctx: cl.ctx, out: cl.out, add: add.slice(0, 8) }
        if (seg) s.seg = 1
        const cold = seg ? 0 : coldRewrite(calls[i - 1], cl)
        if (cold) s.cold = cold
        steps.push(s)
      }
    }
    // Round once at the end so totals stay exact to the token across a day.
    for (const d of Object.values(bd)) for (const v of Object.values(d)) ((v[0] = Math.round(v[0])), (v[1] = Math.round(v[1])))
    return { bd, steps, startup: calls[0]?.ctx ?? 0, compactions }
  }
}

function bump(m: Map<string, number>, k: string, v: number): void {
  m.set(k, (m.get(k) ?? 0) + v)
}
