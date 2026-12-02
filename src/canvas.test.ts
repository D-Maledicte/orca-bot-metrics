// The bot canvas on the made-up home folder: task places, the observed workflow and bot runs.
import * as fs from 'node:fs'
import { assert, test } from 'orca/testing'
import { buildCanvas, placeName, runPlace } from './canvas'
import { readRuns, scan } from './collect'
import { makeHome } from './fixture'

test('names run-log places and bot run places', () => {
  assert.deepEqual(['plan', 'ready', 'build', 'review', 'qa', 'ship', 'done', 'human'].map(placeName), ['Plan', 'Ready', 'Build', 'Review', 'QA', 'Ship', 'Done', 'Human'])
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
