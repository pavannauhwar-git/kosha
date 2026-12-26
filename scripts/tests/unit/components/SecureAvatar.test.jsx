import { render, screen, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const createSignedUrlMock = vi.fn()

vi.mock('../../../../src/lib/supabase', () => ({
  supabase: {
    storage: {
      from: () => ({
        createSignedUrl: createSignedUrlMock,
      }),
    },
  },
}))

import SecureAvatar from '../../../../src/components/ui/SecureAvatar'

describe('SecureAvatar (M20)', () => {
  beforeEach(() => {
    localStorage.clear()
    createSignedUrlMock.mockReset()
  })

  it('clears the previous avatar immediately while the next person loads, and stays cleared on error', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    createSignedUrlMock.mockResolvedValueOnce({ data: { signedUrl: 'https://cdn.example/a.png' }, error: null })

    const { rerender } = render(<SecureAvatar src="user-a/avatar.png" alt="Alice" fallbackInitial="A" />)

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Alice' })).toHaveAttribute('src', 'https://cdn.example/a.png')
    })

    let resolveNext
    createSignedUrlMock.mockReturnValueOnce(new Promise((resolve) => { resolveNext = resolve }))

    rerender(<SecureAvatar src="user-b/avatar.png" alt="Bob" fallbackInitial="B" />)

    // Previous avatar must disappear immediately instead of staying visible for Bob.
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText('B')).toBeInTheDocument()

    resolveNext({ data: null, error: new Error('missing avatar') })
    await waitFor(() => {
      expect(createSignedUrlMock).toHaveBeenCalledTimes(2)
    })

    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(screen.getByText('B')).toBeInTheDocument()
    errorSpy.mockRestore()
  })

  it('refetches a fresh signed URL when the version changes', async () => {
    createSignedUrlMock
      .mockResolvedValueOnce({ data: { signedUrl: 'https://cdn.example/v1.png' }, error: null })
      .mockResolvedValueOnce({ data: { signedUrl: 'https://cdn.example/v2.png' }, error: null })

    const { rerender } = render(<SecureAvatar src="user-a/avatar.png" alt="Alice" version="v1" />)
    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Alice' })).toHaveAttribute('src', 'https://cdn.example/v1.png')
    })

    rerender(<SecureAvatar src="user-a/avatar.png" alt="Alice" version="v2" />)
    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Alice' })).toHaveAttribute('src', 'https://cdn.example/v2.png')
    })
    expect(createSignedUrlMock).toHaveBeenCalledTimes(2)
  })
})
