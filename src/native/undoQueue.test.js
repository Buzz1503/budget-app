import { describe, it, expect } from 'vitest'
import { applyPendingActions, ACTION_TYPES } from './actions'

const state = {
  peptides: [{ id: 'reta', name: 'Reta' }],
  supplements: [{ id: 'fish', name: 'Fish oil' }],
  doseLogs: [{ id: 'l1', peptideId: 'reta', date: '2026-12-30' }],
  supplementLogs: [],
  skips: [{ id: 'k1', kind: 'supplement', supplementId: 'fish', date: '2026-12-30' }],
  nativeState: { processedActionIds: [] },
}

describe('Undo from the Watch and widgets, through the queue', () => {
  it('is a known action type', () => { expect(ACTION_TYPES).toContain('undoDose') })
  it('takes back a log and a skip, once', () => {
    const plan = applyPendingActions(state, [
      { id: 'u1', type: 'undoDose', at: '2026-12-30T09:00:00Z', source: 'watch', payload: { date: '2026-12-30', refId: 'reta' } },
      { id: 'u2', type: 'undoDose', at: '2026-12-30T09:00:01Z', source: 'widget', payload: { date: '2026-12-30', kind: 'supplement', refId: 'fish' } },
      { id: 'u3', type: 'undoDose', at: '2026-12-30T09:00:02Z', source: 'watch', payload: { date: '2026-12-30', refId: 'reta' } },
    ])
    expect(plan.ops).toEqual([
      { op: 'unlog', peptideId: 'reta', date: '2026-12-30' },
      { op: 'unskip', kind: 'supplement', refId: 'fish', date: '2026-12-30' },
    ])
    expect(plan.applied).toEqual(['u1', 'u2'])
    expect(plan.ignored).toEqual([{ id: 'u3', reason: 'nothing' }])
  })
})
