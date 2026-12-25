import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockAuth = {
  profile: { display_name: 'Aarav' },
  updateDisplayName: vi.fn(),
}
const mockCaptureMutationError = vi.fn()

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => mockAuth,
}))

vi.mock('../../../../src/lib/errorReporting', () => ({
  captureMutationError: (...args) => mockCaptureMutationError(...args),
}))

vi.mock('../../../../src/components/ui/Sheet', () => ({
  default: ({ open, title, children }) => (open ? <div role="dialog" aria-label={title}>{children}</div> : null),
}))

vi.mock('../../../../src/components/ui/Input', () => ({
  default: ({ value, onChange, onKeyDown, error, placeholder, disabled }) => (
    <div>
      <input
        aria-label={placeholder}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        disabled={disabled}
      />
      {error && <p role="alert">{error}</p>}
    </div>
  ),
}))

vi.mock('../../../../src/components/ui/Button', () => ({
  default: ({ children, onClick, disabled, loading }) => (
    <button type="button" onClick={onClick} disabled={disabled || loading}>
      {children}
    </button>
  ),
}))

import EditProfileNameDialog from '../../../../src/components/dialogs/EditProfileNameDialog'

describe('EditProfileNameDialog', () => {
  beforeEach(() => {
    mockAuth.profile = { display_name: 'Aarav' }
    mockAuth.updateDisplayName.mockReset()
    mockCaptureMutationError.mockReset()
  })

  it('syncs input with profile display name when opened and clears stale edits on reopen', () => {
    const onClose = vi.fn()
    const { rerender } = render(<EditProfileNameDialog open={false} onClose={onClose} />)

    rerender(<EditProfileNameDialog open={true} onClose={onClose} />)
    const input = screen.getByLabelText('Your display name')
    expect(input).toHaveValue('Aarav')

    fireEvent.change(input, { target: { value: 'Unsaved Draft' } })
    expect(input).toHaveValue('Unsaved Draft')

    rerender(<EditProfileNameDialog open={false} onClose={onClose} />)
    rerender(<EditProfileNameDialog open={true} onClose={onClose} />)
    expect(screen.getByLabelText('Your display name')).toHaveValue('Aarav')
  })

  it('syncs input when profile display name updates while open', () => {
    const onClose = vi.fn()
    const { rerender } = render(<EditProfileNameDialog open={true} onClose={onClose} />)
    expect(screen.getByLabelText('Your display name')).toHaveValue('Aarav')

    mockAuth.profile = { display_name: 'Aarav Sharma' }
    rerender(<EditProfileNameDialog open={true} onClose={onClose} />)
    expect(screen.getByLabelText('Your display name')).toHaveValue('Aarav Sharma')
  })

  it('trims and saves valid display name, then calls onClose', async () => {
    mockAuth.updateDisplayName.mockResolvedValueOnce(undefined)
    const onClose = vi.fn()
    render(<EditProfileNameDialog open={true} onClose={onClose} />)

    fireEvent.change(screen.getByLabelText('Your display name'), { target: { value: '  Meera  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(mockAuth.updateDisplayName).toHaveBeenCalledWith('Meera')
      expect(onClose).toHaveBeenCalledTimes(1)
    })
  })

  it('reports error on save failure and clears error when reopened', async () => {
    mockAuth.updateDisplayName.mockRejectedValueOnce(new Error('Network down'))
    const onClose = vi.fn()
    const { rerender } = render(<EditProfileNameDialog open={true} onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Network down')
    })
    expect(mockCaptureMutationError).toHaveBeenCalledWith(expect.any(Error), { context: 'profile:updateName' })
    expect(onClose).not.toHaveBeenCalled()

    rerender(<EditProfileNameDialog open={false} onClose={onClose} />)
    rerender(<EditProfileNameDialog open={true} onClose={onClose} />)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
