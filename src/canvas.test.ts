// The bot canvas on the made-up home folder: task places, the observed workflow and bot runs.
import * as fs from 'node:fs'
import { assert, test } from 'orca/testing'
import { buildCanvas, placeOf, runPlace } from './canvas'
import { readRuns, scan } from './collect'
import { makeHome } from './fixture'

test('places each run-log line in the pipeline', () => {
  assert.equal(placeOf('stage', 'ready'), 'Ready')
  assert.equal(placeOf('builder-opus', 'claimed-rework'), 'Build')
  assert.equal(placeOf('builder-sonnet', 'opened'), 'Review')
  assert.equal(placeOf('review', 'changes'), 'Build')
  assert.equal(placeOf('review', 'pass'), 'QA')
  assert.equal(placeOf('qa', 'needs-mouse'), 'Human')
  assert.equal(placeOf('shipper', 'merged'), 'Done')
  assert.equal(placeOf('shipper', 'blocked:merge'), 'Ship')
  assert.equal(placeOf('nhip', 'dispatched'), null)
  assert.equal(runPlace('station:builder-opus'), 'Build')
  assert.equal(runPlace('chat'), 'Chat')
  assert.equal(runPlace('station:nhip'), 'Ops')
})

test('builds tasks, workflow edges and bot runs for a project', async () => {
  const now = Date.now()
  const { home, project } = makeHome(now)
  try {
    const { sessions } = await scan(30, home)
    const c = buildCanvas(sessions, { demo: readRuns(project) }, '', 24, now)
    assert.equal(c.project, 'demo')
    assert.deepEqual(c.tasks.map((t) => [t.ref, t.events.map((e) => e[1]).join('>'), t.tokens, t.runs]), [['pr#7', 'Review>Build>QA>Done', 12400, 1]])
    assert.deepEqual(c.edges.map((e) => `${e.from}>${e.to}:${e.n}`).sort(), ['Build>QA:1', 'QA>Done:1', 'Review>Build:1'])
    assert.deepEqual(c.bots.map((b) => [b.bot, b.runs.map((r) => r.place + ':' + r.pr).join(',')]), [['Gilfoyle', 'Review:7'], ['Big Head', 'QA:0']])
  } finally {
    fs.rmSync(home, { recursive: true, force: true })
  }
})
