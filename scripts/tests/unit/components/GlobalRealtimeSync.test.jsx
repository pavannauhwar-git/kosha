import { describe, it, expect, beforeEach } from 'vitest'
import { queryClient } from '../../../../src/lib/queryClient'
import {
  isRelevantSplitwiseRealtimeEvent,
  REALTIME_INVALIDATION_POLICIES,
} from '../../../../src/components/app/GlobalRealtimeSync'

const UID = '11111111-1111-4111-8111-111111111111'

describe('GlobalRealtimeSync', () => {
  beforeEach(() => {
    queryClient.clear()
  })

  it('drops the unused financial_events policy', () => {
    expect(REALTIME_INVALIDATION_POLICIES.some((p) => p.table === 'financial_events')).toBe(false)
  })

  it('invalidates Splitwise child-table DELETE payloads containing only { id } when user has cached groups', () => {
    const deletePayload = { eventType: 'DELETE', old: { id: 'exp-1' } }

    expect(isRelevantSplitwiseRealtimeEvent('split_expenses', deletePayload, UID)).toBe(false)

    queryClient.setQueryData(['splitwise', 'groups', UID], [{ id: 'grp-1', name: 'Goa' }])
    expect(isRelevantSplitwiseRealtimeEvent('split_expenses', deletePayload, UID)).toBe(true)
  })
})
