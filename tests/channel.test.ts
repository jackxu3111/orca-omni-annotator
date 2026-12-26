import { assert, test } from 'orca/testing'
import { createPanelChannel } from '../editor-src/core/channel'

test('a 24-slide export stays inside every rolling panel window and sends once', async () => {
  let time = 0
  const request = createPanelChannel(() => time, async ms => { time += ms })
  const starts: number[] = []
  const calls: string[] = []
  async function receive(action: string) {
    assert.ok(starts.filter(t => time - t < 10_000).length < 120)
    starts.push(time)
    calls.push(action)
    time += 2
  }
  for (let slide = 1; slide <= 24; slide++) {
    for (const op of ['begin', ...Array.from({ length: 10 }, (_, i) => 'chunk' + i), 'finish']) {
      await request(() => receive(slide + ':' + op), true)
    }
  }
  await request(() => receive('send'))
  assert.equal(calls.length, 289)
  assert.deepEqual(calls.slice(-3), ['24:chunk9', '24:finish', 'send'])
  assert.ok(time >= 20_000)
})

test('waits out a rate limit without a delay hint and never replays delivery', async () => {
  const delays: number[] = []
  const request = createPanelChannel(() => 0, async ms => { delays.push(ms) })
  let attempts = 0
  await request(async () => {
    if (!attempts++) throw { code: 'rate_limited' }
  }, true)
  assert.equal(attempts, 2)
  assert.ok(delays[0] >= 10_000)
  let sends = 0
  await assert.rejects(request(async () => { sends++; throw { code: 'rate_limited' } }))
  assert.equal(sends, 1)
  await assert.rejects(request(async () => { throw new Error('timeout') }, true))
  assert.equal(delays.length, 1)
})
