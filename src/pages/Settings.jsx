import { useState, useRef, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Camera, Trash, PencilSimple, BellRinging, ShieldWarning, ShieldCheck, Users, User, Copy, Moon, Sun, House, LinkBreak } from '@phosphor-icons/react'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import EditProfileNameDialog from '../components/dialogs/EditProfileNameDialog'
import ViewProfilePhotoDialog from '../components/dialogs/ViewProfilePhotoDialog'
import Divider from '../components/common/Divider'
import PageBackHeaderPage from '../components/layout/PageBackHeaderPage'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'
import SecureAvatar from '../components/ui/SecureAvatar'
import Sheet from '../components/ui/Sheet'
import Switch from '../components/ui/Switch'
import {
  getReminderPrefs,
  setReminderPrefs,
  getNotificationPermission,
  requestNotificationPermission,
} from '../lib/reminders'
import { useSafeTimeout } from '../hooks/useSafeTimeout'
import { buildJoinInviteUrl, createInvite, deleteInvite, inviteStatusLabel, listInvites, maskInviteUrl, MAX_ACTIVE_INVITES } from '../lib/invites'
import { unlinkPartner } from '../lib/walletSync'
import { getActiveWalletUserId, setActiveWalletUserId } from '../lib/walletStore'
import { fmtDate } from '../lib/utils'
import { shareLink } from '../lib/share'
import { CHANGELOG } from '../lib/changelog'
import { writeLocalStorage } from '../lib/safeStorage'
import { downscaleImage, isValidImageMagicBytes } from '../lib/imageResize'
import { useAppMutation } from '../hooks/useAppMutation'
const MAX_AVATAR_BYTES = 5 * 1024 * 1024
const APP_VERSION = CHANGELOG[0]?.version || '—'

function SettingRow({ icon, label, sublabel, onClick, destructive = false, disabled = false, muted = false, rightElement, toggleState = null }) {
  const toggleA11yProps = typeof toggleState === 'boolean'
    ? {
      role: 'switch',
      'aria-checked': toggleState,
    }
    : {}
  const nonInteractive = disabled || muted

  return (
    <motion.button
      type="button"
      onClick={nonInteractive ? undefined : onClick}
      disabled={disabled}
      aria-disabled={nonInteractive ? 'true' : undefined}
      tabIndex={nonInteractive ? -1 : 0}
      {...toggleA11yProps}
      whileTap={{ scale: 0.985 }}
      transition={{ type: 'spring', stiffness: 400, damping: 25 }}
      className={`w-full flex items-center gap-3 px-4 py-3.5 text-left
                  transition-colors duration-150 active:bg-kosha-surface-2
                  disabled:opacity-50 disabled:bg-transparent disabled:shadow-none disabled:pointer-events-none
                  ${muted ? 'pointer-events-none' : ''}
                  ${destructive ? 'text-expense-text' : 'text-ink'}`}
    >
      <div className={`w-8 h-8 rounded-chip flex items-center justify-center shrink-0
                       ${destructive ? 'bg-expense-bg' : 'bg-brand-container text-on-brand-container'}`}>
        {icon}
      </div>
      <div className="flex-1 min-w-0">
        <p className={`text-[13px] font-semibold leading-snug
                       ${destructive ? 'text-expense-text' : 'text-ink'}`}>
          {label}
        </p>
        {sublabel && (
          <p className="text-[11px] text-ink-3 mt-0.5 truncate">{sublabel}</p>
        )}
      </div>
      {rightElement && (
        <div className="shrink-0 text-ink-3">{rightElement}</div>
      )}
    </motion.button>
  )
}

export default function Settings() {
  const navigate = useNavigate()
  const { user, profile, updateProfile, updatePassword, linkedProfiles, reloadLinkedData, signOut } = useAuth()
  const fileInputRef = useRef(null)
  const { setSafeTimeout } = useSafeTimeout()

  const updateProfileMutation = useAppMutation(updateProfile, { context: 'settings:updateProfile' })
  const createInviteMutation = useAppMutation(createInvite, { context: 'settings:createInvite' })
  const unlinkPartnerMutation = useAppMutation(({ userId, partnerId }) => unlinkPartner(userId, partnerId), { context: 'settings:unlinkWallet' })
  const deleteInviteMutation = useAppMutation(deleteInvite, { context: 'settings:revokeInvite' })
  const updatePasswordMutation = useAppMutation(updatePassword, { context: 'settings:updatePassword' })

  const uploading = updateProfileMutation.isPending
  const creatingInvite = createInviteMutation.isPending
  const passwordSaving = updatePasswordMutation.isPending

  const [photoError, setPhotoError] = useState('')
  const [showEditName, setShowEditName] = useState(false)
  const [showViewPhoto, setShowViewPhoto] = useState(false)
  const [reminderPrefs, setReminderPrefsState] = useState(() => getReminderPrefs())
  const [notificationPermission, setNotificationPermission] = useState(() => getNotificationPermission())
  const [reminderMsg, setReminderMsg] = useState('')
  const [walletInvites, setWalletInvites] = useState([])
  const [walletLoading, setWalletLoading] = useState(false)
  const [walletError, setWalletError] = useState('')
  const [walletMsg, setWalletMsg] = useState('')
  const [revokingId, setRevokingId] = useState('')
  const [unlinkingId, setUnlinkingId] = useState('')
  const [isDark, setIsDark] = useState(() => document.documentElement.classList.contains('dark'))
  const [pendingConfirm, setPendingConfirm] = useState(null)
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false)
  const [showPasswordForm, setShowPasswordForm] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [passwordMsg, setPasswordMsg] = useState('')
  const [showDeleteAccount, setShowDeleteAccount] = useState(false)
  const [deleteAccountText, setDeleteAccountText] = useState('')
  const [deletingAccount, setDeletingAccount] = useState(false)
  const [deleteAccountError, setDeleteAccountError] = useState('')
  const [deleteNeedsSignIn, setDeleteNeedsSignIn] = useState(false)
  const remindersPaused = !reminderPrefs.enabled
  const reminderMasterSwitchStyle = {
    '--md-switch-selected-track-color': 'var(--ds-primary)',
    '--md-switch-selected-handle-color': 'var(--ds-on-primary)',
    '--md-switch-track-color': 'var(--ds-surface-container-highest)',
    '--md-switch-handle-color': 'var(--ds-text-tertiary)',
  }
  const reminderSwitchStyle = remindersPaused
    ? {
      // md-switch is never set to disabled state — it is decorative (the row is
      // the switch). We override the track/handle colors to convey "paused".
      // opacity:1 opts out of Switch's automatic 0.38 fallback — the grey colors
      // already communicate the paused state without additional dimming.
      opacity: 1,
      '--md-switch-selected-track-color': 'var(--ds-surface-container-highest)',
      '--md-switch-selected-handle-color': 'var(--ds-text-disabled)',
      '--md-switch-track-color': 'var(--ds-surface-container-highest)',
      '--md-switch-handle-color': 'var(--ds-text-disabled)',
    }
    : {
      '--md-switch-selected-track-color': 'var(--ds-primary)',
      '--md-switch-selected-handle-color': 'var(--ds-on-primary)',
      '--md-switch-track-color': 'var(--ds-surface-container-highest)',
      '--md-switch-handle-color': 'var(--ds-text-tertiary)',
    }

  useEffect(() => {
    setReminderPrefs(reminderPrefs)
  }, [reminderPrefs])

  useEffect(() => {
    let cancelled = false

    async function loadWalletInvites() {
      if (!user?.id) return
      setWalletLoading(true)
      setWalletError('')
      try {
        const rows = await listInvites({
          supabaseClient: supabase,
          userId: user.id,
          limit: 50,
        })
        if (!cancelled) setWalletInvites(rows)
      } catch (error) {
        if (!cancelled) setWalletError(error?.message || 'Could not load shared wallet invites.')
      } finally {
        if (!cancelled) setWalletLoading(false)
      }
    }

    void loadWalletInvites()
    return () => { cancelled = true }
  }, [user?.id])

  const initial = (profile?.display_name || user?.email || 'K')[0].toUpperCase()
  const avatarUrl = profile?.avatar_url || null
  const displayName = profile?.display_name || 'My Account'
  const pendingInviteCount = walletInvites.filter((invite) => !invite?.used_by).length
  const joinedInviteCount = walletInvites.filter((invite) => !!invite?.used_by).length
  const inviteCapReached = pendingInviteCount >= MAX_ACTIVE_INVITES

  async function handleFileChange(e) {
    const file = e.target.files?.[0]
    if (!file || !user) return

    setPhotoError('')

    if (file.size > MAX_AVATAR_BYTES) {
      setPhotoError('Image must be under 5 MB.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    if (!file.type.startsWith('image/')) {
      setPhotoError('Selected file must be an image.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const valid = await isValidImageMagicBytes(file)
    if (!valid) {
      setPhotoError('Selected file is not a valid image format.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    try {
      const previousPath = profile?.avatar_url || null
      const upload = await downscaleImage(file, 512)
      const ext = upload === file ? (file.name.split('.').pop() || 'jpg') : 'jpg'
      // Path is relative to the bucket root. Storage RLS policies check
      // `name like (auth.uid()::text || '-%')`, so the file must start
      // with the user's UUID — no leading folder prefix.
      const path = `${user.id}-${Date.now()}.${ext}`

      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(path, upload, { cacheControl: '3600', upsert: true, contentType: upload.type || undefined })
      if (uploadError) throw uploadError

      await updateProfileMutation.mutateAsync({ avatar_url: path })
      removeOwnAvatarFile(previousPath)
    } catch (e) {
      setPhotoError(e.message || 'Could not update photo. Try again.')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  // Old photos stay readable by partners until the file itself is deleted.
  function removeOwnAvatarFile(path) {
    if (!path || !user?.id || !path.startsWith(`${user.id}-`)) return
    supabase.storage.from('avatars').remove([path])
      .then(({ error }) => { if (error) throw error })
      .catch((error) => console.warn('[Kosha] could not delete old avatar file', error))
  }

  async function handleDeletePhoto() {
    setPhotoError('')
    try {
      const previousPath = profile?.avatar_url || null
      await updateProfileMutation.mutateAsync({ avatar_url: null })
      removeOwnAvatarFile(previousPath)
    } catch (e) {
      setPhotoError(e.message || 'Could not remove photo. Try again.')
    }
  }

  function toggleReminderField(field) {
    setReminderPrefsState(prev => ({ ...prev, [field]: !prev[field] }))
  }

  function toggleDarkMode() {
    const next = !isDark
    document.documentElement.classList.toggle('dark', next)
    writeLocalStorage('kosha-theme', next ? 'dark' : 'light')
    setIsDark(next)
  }

  async function enableNotifications() {
    const permission = await requestNotificationPermission()
    setNotificationPermission(permission)
    if (permission === 'granted') {
      setReminderMsg('Notifications enabled for reminder alerts.')
      setSafeTimeout(() => setReminderMsg(''), 2500)
      return
    }

    if (permission === 'denied') {
      setReminderMsg('Notifications blocked. Enable them from browser settings.')
      setSafeTimeout(() => setReminderMsg(''), 3200)
    }
  }

  async function copyInviteLink(token) {
    const url = buildJoinInviteUrl(token)
    if (!url) return

    const result = await shareLink({
      title: 'Join Wallet on Kosha',
      url: url,
    })

    if (result.success) {
      if (result.method === 'share') {
        // Shared via native sheet
      } else {
        setWalletMsg('Invite link copied.')
        setSafeTimeout(() => setWalletMsg(''), 2200)
      }
    } else if (!result.aborted) {
      setWalletMsg(url)
      setSafeTimeout(() => setWalletMsg(''), 5000)
    }
  }

  async function handleCreateInvite() {
    if (!user?.id || creatingInvite || inviteCapReached) return
    setWalletError('')
    try {
      const row = await createInviteMutation.mutateAsync({ supabaseClient: supabase, userId: user.id })
      setWalletInvites((prev) => [row, ...prev])
      await copyInviteLink(row.token)
    } catch (error) {
      setWalletError(error?.message || 'Could not create invite link.')
    }
  }

  async function handleUnlinkPartner(partnerId) {
    if (!partnerId || unlinkingId) return
    setPendingConfirm({ kind: 'unlink', partnerId })
    setConfirmDialogOpen(true)
  }

  async function executeUnlinkPartner(partnerId) {
    if (!partnerId || unlinkingId) return
    setUnlinkingId(partnerId)
    setWalletError('')
    try {
      await unlinkPartnerMutation.mutateAsync({ userId: user.id, partnerId })
      if (getActiveWalletUserId() === partnerId) setActiveWalletUserId(user.id)
      await reloadLinkedData()
    } catch (error) {
      setWalletError(error?.message || 'Could not unlink wallet.')
    } finally {
      setUnlinkingId('')
      setConfirmDialogOpen(false)
    }
  }

  async function handleRevokeInvite(invite) {
    const inviteId = invite?.id
    if (!inviteId || revokingId) return
    if (invite.used_by) {
      setPendingConfirm({ kind: 'revoke', invite })
      setConfirmDialogOpen(true)
      return
    }
    await executeRevokeInvite(invite)
  }

  async function executeRevokeInvite(invite) {
    const inviteId = invite?.id
    if (!inviteId || revokingId) return
    const partnerId = invite.used_by || null
    setRevokingId(inviteId)
    setWalletError('')
    try {
      await deleteInviteMutation.mutateAsync({ supabaseClient: supabase, inviteId })
      setWalletInvites((prev) => prev.filter(i => i.id !== inviteId))
      if (partnerId) {
        if (getActiveWalletUserId() === partnerId) setActiveWalletUserId(user.id)
        await reloadLinkedData()
      }
    } catch (error) {
      setWalletError(error?.message || 'Could not revoke invite link.')
    } finally {
      setRevokingId('')
      setConfirmDialogOpen(false)
    }
  }

  async function handleDeleteAccount() {
    if (deleteAccountText.trim() !== 'DELETE' || deletingAccount) return
    setDeletingAccount(true)
    setDeleteAccountError('')
    setDeleteNeedsSignIn(false)
    try {
      const { data, error } = await supabase.functions.invoke('delete-account', {
        body: { confirm: 'DELETE' },
      })
      if (error) {
        const body = error.context?.json ? await error.context.json().catch(() => null) : null
        if (body?.error === 'reauth_required') {
          setDeleteNeedsSignIn(true)
          setDeleteAccountError('For your safety, deleting your account needs a recent sign-in. Sign in again, then delete it from Settings within 10 minutes.')
          setDeletingAccount(false)
          return
        }
        throw error
      }
      if (!data?.ok) throw new Error('Account deletion failed')
      await signOut()
      navigate('/login', { replace: true })
    } catch (error) {
      console.warn('[Kosha] delete account failed', error)
      setDeleteAccountError('Could not delete your account. Check your connection and try again.')
      setDeletingAccount(false)
    }
  }

  async function handlePasswordUpdate(e) {
    e.preventDefault()
    setPasswordError('')
    setPasswordMsg('')

    if (!newPassword.trim()) {
      setPasswordError('Enter a new password.')
      return
    }

    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters.')
      return
    }

    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.')
      return
    }

    try {
      await updatePasswordMutation.mutateAsync(newPassword)
      setPasswordMsg('Password updated successfully.')
      setNewPassword('')
      setConfirmPassword('')
      setShowPasswordForm(false)
    } catch (error) {
      setPasswordError(error?.message || 'Could not update password. Try again.')
    }
  }

  return (
    <PageBackHeaderPage
      title="Account Settings"
      onBack={() => navigate(-1)}
      rightSlot={(
        <button
          type="button"
          onClick={() => navigate('/')}
          className="w-9 h-9 rounded-pill flex items-center justify-center bg-kosha-surface-2 transition-[transform,background-color] duration-200 ease-[var(--ds-spring-fast)] active:scale-95 active:bg-kosha-border"
          aria-label="Go to home"
        >
          <House size={16} className="text-ink-2" />
        </button>
      )}
    >
      <div className="page-stack">
        <div className="fade-up fade-up-1 card p-0 overflow-hidden relative border border-kosha-border/50">
          <div className="p-5 sm:p-6 bg-kosha-card-header border-b border-kosha-border relative overflow-hidden">

            <div className="flex items-center gap-5 sm:gap-7 relative z-10">
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setShowViewPhoto(true)}
                  aria-label="View profile photo"
                  className="w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-kosha-surface 
                             flex items-center justify-center overflow-hidden 
                             border-2 border-kosha-border shadow-xl cursor-pointer 
                             active:scale-95 transition-[transform,border-color,box-shadow] duration-200 ease-[var(--ds-spring-fast)] 
                             hover:border-brand/30 hover:shadow-2xl"
                >
                  {avatarUrl ? (
                    <SecureAvatar
                      src={avatarUrl}
                      alt={displayName}
                      fallbackInitial={(displayName || 'K')[0].toUpperCase()}
                      version={profile?.updated_at || avatarUrl}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[28px] sm:text-[32px] font-bold text-ink">{initial}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                  className="absolute bottom-0 right-0 sm:bottom-0 sm:right-0 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-kosha-surface text-ink-3 shadow-md border border-kosha-border flex items-center justify-center active:scale-90 transition-[transform,color,border-color] duration-200 ease-[var(--ds-spring-fast)] disabled:opacity-60 hover:text-brand hover:border-brand/30"
                  aria-label="Change photo"
                >
                  <Camera size={13} />
                </button>
              </div>

              <div className="min-w-0 flex-1">
                <p className="text-[18px] sm:text-[22px] font-bold text-ink tracking-tight truncate leading-tight">{displayName}</p>
                <p className="text-[12px] sm:text-[13px] text-ink-3 truncate mt-0.5">{user?.email}</p>
                <div className="mt-2.5 inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-pill bg-brand-container text-on-brand-container border border-brand/15 uppercase tracking-wider shadow-sm">
                  <ShieldWarning size={12} /> Private account
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-col">
            <SettingRow
              icon={<PencilSimple size={16} />}
              label="Edit display name"
              onClick={() => setShowEditName(true)}
            />
            <Divider />
            <SettingRow
              icon={<Camera size={16} />}
              label="Update profile photo"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            />
            {avatarUrl && (
              <>
                <Divider />
                <SettingRow
                  icon={<Trash size={16} className="text-expense-text" />}
                  label="Remove photo"
                  onClick={handleDeletePhoto}
                  destructive
                  disabled={uploading}
                />
              </>
            )}
            {photoError && (
              <div className="px-4 py-3 bg-expense-bg border-t border-expense-border">
                <p className="text-[12px] text-expense-text">{photoError}</p>
              </div>
            )}
          </div>
        </div>

        {/* ── Appearance section ──────────────────────────────────── */}
        <div className="fade-up fade-up-2">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Appearance
          </p>
          <div className="card overflow-hidden p-0">
            <SettingRow
              icon={isDark ? <Moon size={16} /> : <Sun size={16} />}
              label="Dark mode"
              sublabel={isDark ? 'Currently dark' : 'Currently light'}
              onClick={toggleDarkMode}
              toggleState={isDark}
              rightElement={<Switch checked={isDark} decorative />}
            />
          </div>
        </div>

        {/* ── Security section ────────────────────────────────────── */}
        {user?.app_metadata?.provider === 'email' && (
          <div className="fade-up fade-up-3">
            <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
              Security
            </p>
            <div className="card overflow-hidden p-0">
              <SettingRow
                icon={<ShieldWarning size={16} />}
                label="Change password"
                sublabel="Update the password used for sign in"
                onClick={() => {
                  setShowPasswordForm((prev) => !prev)
                  setPasswordError('')
                  setPasswordMsg('')
                }}
                rightElement={(
                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-pill ${showPasswordForm ? 'bg-brand-container text-on-brand-container' : 'bg-kosha-surface-2 text-ink-3'}`}>
                    {showPasswordForm ? 'OPEN' : 'CLOSED'}
                  </span>
                )}
              />

              {showPasswordForm && (
                <>
                  <Divider />
                  <form onSubmit={handlePasswordUpdate} className="px-4 py-3 space-y-3">
                    <input
                      type="email"
                      name="username"
                      autoComplete="username"
                      value={user?.email || ''}
                      readOnly
                      tabIndex={-1}
                      aria-hidden="true"
                      className="sr-only"
                    />

                    <Input
                      label="New password"
                      name="new-password"
                      type="password"
                      placeholder="At least 8 characters"
                      helperText="Min 8 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      autoComplete="new-password"
                      disabled={passwordSaving}
                    />

                    <Input
                      label="Confirm new password"
                      name="confirm-new-password"
                      type="password"
                      placeholder="Re-enter your password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      autoComplete="new-password"
                      disabled={passwordSaving}
                    />

                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      fullWidth
                      loading={passwordSaving}
                    >
                      Update password
                    </Button>
                  </form>
                </>
              )}
            </div>

            {(passwordError || passwordMsg) && (
              <p className={`text-[12px] mt-2 px-1 ${passwordError ? 'text-expense-text' : 'text-ink-3'}`}>
                {passwordError || passwordMsg}
              </p>
            )}
          </div>
        )}

        {/* ── Reminders section ───────────────────────────────────── */}
        <div className="fade-up fade-up-3">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Reminders
          </p>
          <div className="card overflow-hidden p-0">
            <div className="px-4 py-3 bg-kosha-card-header border-b border-kosha-border flex items-center justify-between gap-2">
              <div>
                <p className="text-[13px] font-semibold text-ink">Reminder engine</p>
                <p className="text-[11px] text-ink-3 mt-0.5">Alerts appear while Kosha is open on this device</p>
              </div>
              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-pill ${reminderPrefs.enabled ? 'bg-income-bg text-income-text' : 'bg-kosha-surface text-ink-3 border border-kosha-border'}`}>
                {reminderPrefs.enabled ? 'Active' : 'Paused'}
              </span>
            </div>

            <SettingRow
              icon={<BellRinging size={16} className="text-accent-text" />}
              label="Enable reminders"
              sublabel="Turn reminder notifications on or off"
              onClick={() => toggleReminderField('enabled')}
              toggleState={reminderPrefs.enabled}
              rightElement={(
                <Switch
                  checked={reminderPrefs.enabled}
                  decorative
                  style={reminderMasterSwitchStyle}
                />
              )}
            />
            <Divider />
            <SettingRow
              icon={<BellRinging size={16} className="text-accent-text" />}
              label="Bills due alerts"
              sublabel={remindersPaused ? 'Alert while Kosha is open when bills are near due (paused while reminder engine is off)' : 'Alert while Kosha is open when bills are near due'}
              onClick={() => toggleReminderField('bill_due')}
              muted={remindersPaused}
              toggleState={reminderPrefs.bill_due}
              rightElement={(
                <Switch
                  checked={reminderPrefs.bill_due}
                  decorative
                  style={reminderSwitchStyle}
                />
              )}
            />
            <Divider />
            <SettingRow
              icon={<ShieldWarning size={16} className="text-accent-text" />}
              label="Spending pace alerts"
              sublabel={remindersPaused ? 'Alert while Kosha is open when spending runs above month pace (paused while reminder engine is off)' : 'Alert while Kosha is open when spending runs above month pace'}
              onClick={() => toggleReminderField('spending_pace')}
              muted={remindersPaused}
              toggleState={reminderPrefs.spending_pace}
              rightElement={(
                <Switch
                  checked={reminderPrefs.spending_pace}
                  decorative
                  style={reminderSwitchStyle}
                />
              )}
            />
            <Divider />
            <SettingRow
              icon={<BellRinging size={16} className="text-accent-text" />}
              label="Notification permission"
              sublabel={`Current: ${notificationPermission}`}
              onClick={enableNotifications}
              rightElement={<span className="text-[11px] font-semibold">Request</span>}
            />
          </div>
          {reminderMsg && (
            <p className="text-[12px] text-ink-3 mt-2 px-1">{reminderMsg}</p>
          )}
        </div>

        {/* ── Linked wallets section ────────────────────────────────── */}
        <div className="fade-up fade-up-4">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Linked Wallets
          </p>
          <div className="card overflow-hidden p-0">
            {linkedProfiles.length === 0 ? (
              <div className="px-4 py-8 text-center bg-kosha-surface-2">
                <div className="w-10 h-10 rounded-full bg-kosha-surface flex items-center justify-center mx-auto mb-3">
                  <Users size={18} className="text-ink-3" />
                </div>
                <p className="text-[13px] font-semibold text-ink">No linked wallets yet</p>
                <p className="text-[11px] text-ink-3 mt-1 px-4">
                  Pair with a partner or family member to sync your transactions and balances.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-kosha-border">
                {linkedProfiles.map((lp) => (
                  <div key={lp.id} className="px-4 py-3.5 flex items-center justify-between gap-3 bg-kosha-surface-2">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-full bg-brand-container flex items-center justify-center overflow-hidden border border-brand/20 shrink-0">
                        {lp.avatar_url ? (
                          <SecureAvatar
                            src={lp.avatar_url}
                            alt=""
                            fallbackInitial={lp.display_name?.[0]?.toUpperCase()}
                            version={lp.updated_at || lp.avatar_url}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <User size={16} className="text-on-brand-container" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold text-ink leading-tight truncate">{lp.display_name}</p>
                        <p className="text-[11px] text-ink-3 mt-1 flex items-center gap-1.5 uppercase font-bold tracking-wider">
                          <span className="w-1.5 h-1.5 rounded-full bg-income animate-pulse motion-reduce:animate-none" />
                          Live Sync Active
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={<LinkBreak size={13} />}
                      onClick={() => { void handleUnlinkPartner(lp.id) }}
                      loading={unlinkingId === lp.id}
                      className="shrink-0 text-expense-text hover:bg-expense-bg h-8 px-2.5 text-[11px] font-semibold"
                    >
                      Unlink
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── Invite to link section ───────────────────────────────── */}
        <div className="fade-up fade-up-5">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Invite to Link Wallet
          </p>
          <div className="card overflow-hidden p-0">
            <div className="px-4 py-3.5 bg-kosha-card-header border-b border-kosha-border flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-ink">Generate link</p>
                <p className="text-[11px] text-ink-3 mt-0.5">Invite others to sync their wallet with yours. Your partner will see all your transactions, bills and loans, and you&apos;ll see theirs. Links work once and expire after 7 days.</p>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon={<Users size={14} />}
                onClick={() => { void handleCreateInvite() }}
                disabled={inviteCapReached}
                loading={creatingInvite}
                className="shrink-0"
              >
                Invite
              </Button>
            </div>

            <div className="px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-semibold text-ink-3">Recent invite links</p>
                <div className="flex items-center gap-2">
                  {joinedInviteCount > 0 && (
                    <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-income-bg text-income-text">
                      {joinedInviteCount} joined
                    </span>
                  )}
                  <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-kosha-surface text-ink-3 border border-kosha-border">
                    {pendingInviteCount}/{MAX_ACTIVE_INVITES} pending
                  </span>
                </div>
              </div>
              {walletLoading ? (
                <p className="text-[12px] text-ink-3">Loading invites…</p>
              ) : walletInvites.length === 0 ? (
                <p className="text-[12px] text-ink-3">No invite links yet.</p>
              ) : (
                walletInvites.map((invite) => {
                  const status = inviteStatusLabel(invite)
                  return (
                    <div key={invite.id} className="mini-panel px-2.5 py-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] text-ink-3">{fmtDate(invite.created_at)}</p>
                        <span className={`text-[11px] font-semibold px-1.5 py-0.5 rounded-full ${status === 'Joined' ? 'bg-income-bg text-income-text' : 'bg-warning-bg text-warning-text'}`}>
                          {status}
                        </span>
                      </div>
                      <p className="text-[11px] text-ink-2 mt-1 truncate">{maskInviteUrl(invite.token)}</p>
                      {status === 'Expired' && (
                        <p className="text-[11px] text-ink-3 mt-1">This link has expired. Remove it to create a new one.</p>
                      )}
                      <div className="flex items-center gap-3">
                        {!invite.used_by && status !== 'Expired' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mt-1.5 px-0 h-auto text-[11px] text-brand font-semibold"
                            icon={<Copy size={12} />}
                            onClick={() => { void copyInviteLink(invite.token) }}
                          >
                            Copy link
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mt-1.5 px-0 h-auto text-[11px] text-expense-text font-semibold"
                          icon={<Trash size={12} />}
                          onClick={() => { void handleRevokeInvite(invite) }}
                          loading={revokingId === invite.id}
                        >
                          {invite.used_by ? 'Remove & Unlink' : 'Remove'}
                        </Button>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          </div>
          {inviteCapReached && (
            <p className="text-[12px] text-ink-3 mt-2 px-1">
              Revoke or use existing invite links to create new ones. Maximum {MAX_ACTIVE_INVITES} active invites are allowed.
            </p>
          )}
          {(walletMsg || walletError) && (
            <p className={`text-[12px] mt-2 px-1 ${walletError ? 'text-expense-text' : 'text-ink-3'}`}>
              {walletError || walletMsg}
            </p>
          )}
        </div>

        {/* ── Share Kosha section ─────────────────────────────────── */}
        <div className="fade-up fade-up-6">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Share Kosha
          </p>
          <div className="card p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-[13px] font-semibold text-ink">Invite Friends</p>
              <p className="text-[11px] text-ink-3 mt-0.5">Help others track their finances with Kosha.</p>
            </div>
            <Button
              variant="primary"
              size="sm"
              className="h-8 px-4"
              onClick={async () => {
                try {
                  await shareLink({
                    url: window.location.origin
                  })
                } catch (e) {
                  console.error('Share failed', e)
                }
              }}
            >
              Share App
            </Button>
          </div>
        </div>
        {/* ── Privacy and account section ─────────────────────────── */}
        <div className="fade-up fade-up-7">
          <p className="text-[11px] font-semibold text-ink-3 uppercase tracking-[0.08em] mb-2 px-1">
            Privacy and account
          </p>
          <div className="card overflow-hidden p-0">
            <SettingRow
              icon={<ShieldCheck size={16} className="text-brand" />}
              label="Privacy notice"
              sublabel="What Kosha stores, where, and how to delete it"
              onClick={() => navigate('/about#privacy')}
            />
            <Divider />
            <SettingRow
              icon={<Trash size={16} className="text-expense-text" />}
              label="Delete account"
              sublabel="Permanently erase your account and data"
              onClick={() => {
                setShowDeleteAccount((prev) => !prev)
                setDeleteAccountText('')
                setDeleteAccountError('')
                setDeleteNeedsSignIn(false)
              }}
              destructive
            />
            {showDeleteAccount && (
              <>
                <Divider />
                <div className="px-4 py-3 space-y-3">
                  <p className="text-[12px] text-ink-2 leading-relaxed">
                    This permanently deletes your account, transactions, bills, loans, budgets, profile photo and bug reports, and unlinks every partner. Trips only you can open are deleted. In shared trips, other members keep their own entries and your name is removed. This can&apos;t be undone — export a CSV first if you want a copy.
                  </p>
                  <Input
                    label="Type DELETE to confirm"
                    name="delete-account-confirm"
                    value={deleteAccountText}
                    onChange={(e) => setDeleteAccountText(e.target.value)}
                    autoComplete="off"
                    disabled={deletingAccount}
                  />
                  <Button
                    variant="danger"
                    size="md"
                    fullWidth
                    onClick={() => { void handleDeleteAccount() }}
                    loading={deletingAccount}
                    disabled={deleteAccountText.trim() !== 'DELETE'}
                  >
                    Delete my account forever
                  </Button>
                  {deleteAccountError && (
                    <p className="text-[12px] text-expense-text">{deleteAccountError}</p>
                  )}
                  {deleteNeedsSignIn && (
                    <Button
                      variant="secondary"
                      size="md"
                      fullWidth
                      onClick={async () => {
                        await signOut()
                        navigate('/login', { replace: true, state: { from: '/settings' } })
                      }}
                    >
                      Sign in again
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="fade-up fade-up-8 py-6 flex flex-col items-center gap-1 opacity-50">
          <p className="text-[11px] font-bold text-ink-3 uppercase tracking-widest">Kosha Finance</p>
          <p className="text-[11px] text-ink-4">Version {APP_VERSION}</p>
        </div>
      </div>

      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        name="avatar-upload"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Edit name dialog */}
      <EditProfileNameDialog
        open={showEditName}
        onClose={() => setShowEditName(false)}
      />

      {/* View profile photo dialog */}
      <ViewProfilePhotoDialog
        open={showViewPhoto}
        onClose={() => setShowViewPhoto(false)}
        avatarUrl={avatarUrl}
        displayName={displayName}
        initial={initial}
      />

      <Sheet
        open={confirmDialogOpen}
        onClose={() => { if (!unlinkingId && !revokingId) setConfirmDialogOpen(false) }}
        variant="center"
        title={pendingConfirm?.kind === 'revoke' ? 'Remove invite & unlink?' : 'Unlink wallet?'}
        dismissOnBackdrop={!unlinkingId && !revokingId}
        showClose={!unlinkingId && !revokingId}
      >
        <p className="text-[13px] text-ink-2 leading-relaxed mb-5">
          {pendingConfirm?.kind === 'revoke'
            ? 'Remove this invite and unlink the wallet? You will no longer see each other’s transactions.'
            : 'Are you sure you want to unlink this wallet? You will no longer be able to access their data.'}
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => setConfirmDialogOpen(false)} disabled={!!unlinkingId || !!revokingId}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={!!unlinkingId || !!revokingId}
            onClick={() => {
              if (!pendingConfirm) return
              if (pendingConfirm.kind === 'revoke') void executeRevokeInvite(pendingConfirm.invite)
              else void executeUnlinkPartner(pendingConfirm.partnerId)
            }}
          >
            {pendingConfirm?.kind === 'revoke' ? 'Remove' : 'Unlink'}
          </Button>
        </div>
      </Sheet>
    </PageBackHeaderPage>
  )
}
