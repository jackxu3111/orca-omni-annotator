// Orca allows 120 panel messages per rolling 10 seconds. Reserve capacity for
// other frame events and settings while exporting multiple slides.
const windowMs = 10_000
const budget = 108
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export function createPanelChannel(now = Date.now, wait = sleep) {
  const starts: number[] = []
  return async function panelRequest<T>(request: () => Promise<T>, retryLimited = false): Promise<T> {
    for (let retry = 0; ; retry++) {
      for (;;) {
        const time = now()
        while (starts.length && starts[0] <= time - windowMs) starts.shift()
        if (starts.length < budget) {
          starts.push(time)
          break
        }
        await wait(starts[0] + windowMs - time + 50)
      }
      try {
        return await request()
      } catch (err) {
        const error = err as { code?: string; retryAfterMs?: number }
        // Only retry explicit admission refusals. Some panel errors omit the delay.
        if (!retryLimited || error?.code !== 'rate_limited' || retry >= 4) throw err
        await wait(error.retryAfterMs || windowMs + 50)
      }
    }
  }
}

export const panelRequest = createPanelChannel()

export function uploadRequest<T>(request: () => Promise<T>) {
  return panelRequest(request, true)
}
