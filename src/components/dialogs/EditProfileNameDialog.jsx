import { useState, useEffect, useRef } from 'react'
import { captureMutationError } from '../../lib/errorReporting'
import { useAuth } from '../../context/AuthContext'
import Button from '../ui/Button'
import Input from '../ui/Input'
import Sheet from '../ui/Sheet'

export default function EditProfileNameDialog({ open, onClose }) {
  const { profile, updateDisplayName } = useAuth()
  const displayName = profile?.display_name || ''
  const [name, setName] = useState(() => (open ? displayName : ''))
  const [prevOpen, setPrevOpen] = useState(open)
  const [prevDisplayName, setPrevDisplayName] = useState(displayName)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef(null)
  const mountedRef = useRef(true)

  // Set on every mount: StrictMode unmounts and remounts once in development.
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  // Sync input with current profile name whenever dialog opens or profile updates
  if (open !== prevOpen || (open && displayName !== prevDisplayName)) {
    setPrevOpen(open)
    setPrevDisplayName(displayName)
    if (open) {
      setName(displayName)
      setError('')
    }
  }

  async function handleSave() {
    if (saving) return
    const trimmed = name.trim()
    if (!trimmed) { setError('Name cannot be empty.'); return }
    setSaving(true)
    setError('')
    try {
      await updateDisplayName(trimmed) // must strictly await mutation+refetch
      if (mountedRef.current) onClose()
    } catch (e) {
      captureMutationError(e, { context: 'profile:updateName' })
      if (mountedRef.current) setError(e.message || 'Could not update name. Try again.')
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  function handleKeyDown(e) {
    if (e.key === 'Enter') handleSave()
  }

    return (<Sheet
      open={open}
      onClose={saving ? () => {} : onClose}
      variant="center"
      title="Edit Display Name"
      dismissOnBackdrop={!saving}
      showClose={!saving}
      initialFocusSelector="md-outlined-text-field,input,[contenteditable]"
    >
      <Input
        ref={inputRef}
        placeholder="Your display name"
        value={name}
        onChange={e => { setName(e.target.value); setError('') }}
        onKeyDown={handleKeyDown}
        error={error || undefined}
        maxLength={50}
        disabled={saving}
        className="mb-3"
      />

      <div className="flex gap-3 mt-4">
        <Button
          variant="ghost"
          fullWidth
          onClick={saving ? undefined : onClose}
          disabled={saving}
          className="flex-1"
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          fullWidth
          onClick={handleSave}
          disabled={!name.trim()}
          loading={saving}
          className="flex-1"
        >
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </Sheet>)
}
