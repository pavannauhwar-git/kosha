import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

const mockAuth = {
  user: null,
  loading: false,
  signInWithGoogle: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  requestPasswordReset: vi.fn(),
  updatePassword: vi.fn(),
}

vi.mock('framer-motion', () => ({
  motion: new Proxy({}, {
    get: (_, tag) => ({ children, ...rest }) => {
      const Tag = tag
      return <Tag {...rest}>{children}</Tag>
    },
  }),
  AnimatePresence: ({ children }) => <>{children}</>,
  useReducedMotion: () => true,
}))

vi.mock('../../../../src/context/AuthContext', () => ({
  useAuth: () => mockAuth,
}))

vi.mock('../../../../src/components/ui/Input', () => ({
  default: ({ label, placeholder, value, onChange, type = 'text', name, disabled }) => (
    <input
      aria-label={label}
      placeholder={placeholder}
      value={value ?? ''}
      onChange={onChange}
      type={type}
      name={name}
      disabled={disabled}
    />
  ),
}))

import Login from '../../../../src/pages/Login'

function renderLogin(entry = '/login') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Login />
    </MemoryRouter>
  )
}

describe('Login page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAuth.user = null
    mockAuth.loading = false
  })

  it('shows check-your-email notice when signup returns no session (L8)', async () => {
    mockAuth.signUpWithEmail.mockResolvedValueOnce({ user: { id: 'u1' }, session: null })

    const { container } = renderLogin('/login?mode=signup')
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('At least 8 characters'), { target: { value: 'strongpass1' } })

    fireEvent.submit(container.querySelector('form'))

    await waitFor(() => {
      expect(mockAuth.signUpWithEmail).toHaveBeenCalledWith('new@example.com', 'strongpass1')
    })
    expect(await screen.findByText(/check your email/i)).toBeInTheDocument()
  })

  it('shows a clear error message for invalid login credentials', async () => {
    mockAuth.signInWithEmail.mockRejectedValueOnce(new Error('Invalid login credentials'))

    const { container } = renderLogin('/login')
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'user@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'wrongpass' } })

    fireEvent.submit(container.querySelector('form'))

    expect(await screen.findByText('Incorrect email or password. Try again.')).toBeInTheDocument()
  })
})
