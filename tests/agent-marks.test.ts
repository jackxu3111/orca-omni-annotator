import { assert, test } from 'orca/testing'
import { agentMark } from '../editor-src/core/agent-marks'

test('all built-in Orca agent IDs resolve to offline brand artwork', () => {
  const ids = `claude claude-agent-teams openclaude codex grok copilot opencode2 opencode
    mimo-code minimax-code ante trae muse dsh qoder qoder-cn zcode pi omp prime-agent gemini
    antigravity aider goose amp kilo kiro crush aug autohand cline codebuff freebuff command-code
    continue cursor droid kimi mistral-vibe qwen-code rovo hermes devin openclaw codebuddy jcode reasonix`
  for (const id of ids.split(/\s+/)) {
    const { mark } = agentMark(id)
    assert.ok(mark, id)
    if (typeof mark === 'string') assert.match(mark, /^data:image\/png;base64,iVBOR/)
    else assert.ok(mark.paths.length && mark.paths.every(path => /^[Mm]/.test(path)), id)
  }
  assert.equal(agentMark('GitHub Copilot').mark, agentMark('copilot').mark)
  assert.notEqual(agentMark('antigravity').mark, agentMark('gemini').mark)
  assert.equal(agentMark('unknown').mark, undefined)
})
