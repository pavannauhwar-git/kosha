import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  optimisticallyInsertSplitGroup,
  optimisticallyDeleteSplitGroup,
  optimisticallyDeleteSplitExpense,
  optimisticallyInsertSplitExpense,
  optimisticallyDeleteSplitSettlement,
  optimisticallyInsertSplitSettlement,
  previewSplitGroupInviteMutation,
} from '../../../../src/hooks/useSplitwise'
import { queryClient } from '../../../../src/lib/queryClient'
import { supabase } from '../../../../src/lib/supabase'
import { getAuthUserId } from '../../../../src/lib/authStore'

vi.mock('../../../../src/lib/queryClient', () => ({
  queryClient: {
    setQueryData: vi.fn(),
    getQueryData: vi.fn(),
  },
}))

vi.mock('../../../../src/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(),
  },
}))

vi.mock('../../../../src/lib/authStore', () => ({
  getAuthUserId: vi.fn(() => 'user1'),
}))

describe('useSplitwise optimistic updates', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('optimisticallyInsertSplitGroup', () => {
    it('does nothing if no userId is provided', () => {
      optimisticallyInsertSplitGroup({ id: '1' }, null)
      expect(queryClient.setQueryData).not.toHaveBeenCalled()
    })

    it('inserts a new group if cache is empty', () => {
      optimisticallyInsertSplitGroup({ id: '1', name: 'Test' }, 'user1')
      const [[key, updater]] = queryClient.setQueryData.mock.calls
      expect(key).toEqual(['splitwise', 'groups', 'user1'])
      const updated = updater(undefined) // simulate empty cache
      expect(updated).toEqual([{ id: '1', name: 'Test' }])
    })

    it('prepends a new group to existing cache', () => {
      optimisticallyInsertSplitGroup({ id: '2', name: 'Test 2' }, 'user1')
      const [[, updater]] = queryClient.setQueryData.mock.calls
      const updated = updater([{ id: '1', name: 'Test 1' }])
      expect(updated).toEqual([{ id: '2', name: 'Test 2' }, { id: '1', name: 'Test 1' }])
    })

    it('does not duplicate groups if they already exist', () => {
      optimisticallyInsertSplitGroup({ id: '1', name: 'Test' }, 'user1')
      const [[, updater]] = queryClient.setQueryData.mock.calls
      const existing = [{ id: '1', name: 'Test' }]
      const updated = updater(existing)
      expect(updated).toBe(existing) // returns same array ref
    })
  })

  describe('optimisticallyDeleteSplitGroup', () => {
    it('removes a group from cache', () => {
      optimisticallyDeleteSplitGroup('1', 'user1')
      const [[, updater]] = queryClient.setQueryData.mock.calls
      const existing = [{ id: '1' }, { id: '2' }]
      const updated = updater(existing)
      expect(updated).toEqual([{ id: '2' }])
    })

    it('handles empty cache gracefully', () => {
      optimisticallyDeleteSplitGroup('1', 'user1')
      const [[, updater]] = queryClient.setQueryData.mock.calls
      const updated = updater(undefined)
      expect(updated).toEqual([])
    })

    it('returns a rollback that restores the previous list', () => {
      const existing = [{ id: '1' }, { id: '2' }]
      queryClient.getQueryData.mockReturnValueOnce(existing)
      const rollback = optimisticallyDeleteSplitGroup('1', 'user1')
      rollback()
      expect(queryClient.setQueryData).toHaveBeenLastCalledWith(['splitwise', 'groups', 'user1'], existing)
    })
  })

  describe('optimisticallyInsertSplitExpense', () => {
    it('inserts expense', () => {
      optimisticallyInsertSplitExpense('group1', { id: 'exp1' })
      const [[key, updater]] = queryClient.setQueryData.mock.calls
      expect(key).toEqual(['splitwise', 'expenses', 'group1'])
      
      const updatedEmpty = updater(undefined)
      expect(updatedEmpty).toEqual([{ id: 'exp1' }])

      const updatedPrepend = updater([{ id: 'exp2' }])
      expect(updatedPrepend).toEqual([{ id: 'exp1' }, { id: 'exp2' }])

      const updatedReplace = updater([{ id: 'exp1', old: true }])
      expect(updatedReplace).toEqual([{ id: 'exp1' }])
    })
  })

  describe('optimisticallyDeleteSplitExpense', () => {
    it('deletes expense', () => {
      optimisticallyDeleteSplitExpense('group1', 'exp1')
      const [[key, updater]] = queryClient.setQueryData.mock.calls
      expect(key).toEqual(['splitwise', 'expenses', 'group1'])
      
      const updated = updater([{ id: 'exp1' }, { id: 'exp2' }])
      expect(updated).toEqual([{ id: 'exp2' }])
    })
  })

  describe('optimisticallyInsertSplitSettlement', () => {
    it('inserts settlement', () => {
      optimisticallyInsertSplitSettlement('group1', { id: 'set1' })
      const [[key, updater]] = queryClient.setQueryData.mock.calls
      expect(key).toEqual(['splitwise', 'settlements', 'group1'])
      
      const updated = updater([{ id: 'set2' }])
      expect(updated).toEqual([{ id: 'set1' }, { id: 'set2' }])
    })
  })

  describe('optimisticallyDeleteSplitSettlement', () => {
    it('deletes settlement', () => {
      optimisticallyDeleteSplitSettlement('group1', 'set1')
      const [[key, updater]] = queryClient.setQueryData.mock.calls
      expect(key).toEqual(['splitwise', 'settlements', 'group1'])
      
      const updated = updater([{ id: 'set1' }])
      expect(updated).toEqual([])
    })
  })

  describe('previewSplitGroupInviteMutation', () => {
    beforeEach(() => {
      getAuthUserId.mockReset()
      getAuthUserId.mockReturnValue('user1')
    })

    it('returns preview when signed out and group_id is null', async () => {
      getAuthUserId.mockImplementation(() => {
        throw new Error('Not signed in')
      })
      supabase.rpc.mockResolvedValueOnce({
        data: { group_id: null, group_name: 'Goa Trip', invited_role: 'member' },
        error: null,
      })

      const result = await previewSplitGroupInviteMutation('  abc-token  ')
      expect(supabase.rpc).toHaveBeenCalledWith('split_preview_group_invite', { p_token: 'abc-token' })
      expect(result).toEqual({ group_id: null, group_name: 'Goa Trip', invited_role: 'member' })
    })

    it('throws when signed out and group_name is missing', async () => {
      getAuthUserId.mockImplementation(() => {
        throw new Error('Not signed in')
      })
      supabase.rpc.mockResolvedValueOnce({
        data: { group_id: null, group_name: null, invited_role: 'member' },
        error: null,
      })

      await expect(previewSplitGroupInviteMutation('abc-token')).rejects.toThrow('Invite preview unavailable.')
    })

    it('returns preview when signed in and group_id is present', async () => {
      getAuthUserId.mockReturnValue('user1')
      supabase.rpc.mockResolvedValueOnce({
        data: { group_id: 'group-1', group_name: 'Goa Trip', invited_role: 'member' },
        error: null,
      })

      const result = await previewSplitGroupInviteMutation('abc-token')
      expect(result).toEqual({ group_id: 'group-1', group_name: 'Goa Trip', invited_role: 'member' })
    })

    it('throws when signed in and group_id is missing', async () => {
      getAuthUserId.mockReturnValue('user1')
      supabase.rpc.mockResolvedValueOnce({
        data: { group_id: null, group_name: 'Goa Trip', invited_role: 'member' },
        error: null,
      })

      await expect(previewSplitGroupInviteMutation('abc-token')).rejects.toThrow('Invite preview unavailable.')
    })
  })
})
