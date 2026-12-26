import { useState, useEffect, useCallback, useRef } from 'react'
import { clearPersistedQueryCache } from '../lib/queryPersister'
import { supabase } from '../lib/supabase.js'
import { queryClient } from '../lib/queryClient.js'
import { setAuthUser, clearAuthUser, getAuthUserId } from '../lib/authStore.js'
import { flushAllUndoableDeletes } from './useUndoableDelete.js'
import { setErrorReportingUser, clearErrorReportingUser } from '../lib/errorReporting.js'
import { initActiveWallet, clearActiveWallet } from '../lib/walletStore.js'
import { fetchLinkedUserIds, fetchLinkedProfiles } from '../lib/walletSync.js'
import { purgeUserScopedKeys, purgeServiceWorkerCaches } from '../lib/safeStorage.js'
import { clearRuntimeDiagnostics } from '../lib/runtimeMonitor.js'
import { clearAllPendingInvites } from '../lib/invites.js'
import { readStoredSessionUser, getCacheOwner, setCacheOwner } from '../lib/storedSession.js'
import { _resetRecurringSyncState } from './useTransactions.js'

const USER_PROFILE_QUERY_KEY = ['user-profile']
const PROFILE_COLUMNS = 'id, display_name, avatar_url, onboarded'

// One place to wipe every device-local trace of the signed-in user.
// Called from both the imperative `signOut()` and the passive `SIGNED_OUT`
// auth event (other tab signed out, server revoked the token, refresh
// failed). Without this, the next user to sign in on the same device sees
// the previous user's data via React Query memory, Workbox cache, or our
// own localStorage keys.
async function purgeAllUserScopedState() {
  try { queryClient.clear() } catch (err) { console.warn('[Kosha] queryClient.clear failed', err) }
  try { await clearPersistedQueryCache() } catch (err) { console.warn('[Kosha] clearPersistedQueryCache failed', err) }
  try { _resetRecurringSyncState() } catch (err) { console.warn('[Kosha] _resetRecurringSyncState failed', err) }
  try { purgeUserScopedKeys() } catch (err) { console.warn('[Kosha] purgeUserScopedKeys failed', err) }
  try { clearRuntimeDiagnostics() } catch (err) { console.warn('[Kosha] clearRuntimeDiagnostics failed', err) }
  try { await purgeServiceWorkerCaches() } catch (err) { console.warn('[Kosha] purgeServiceWorkerCaches failed', err) }
}

function removeLocalSupabaseSession() {
  try { supabase.auth.stopAutoRefresh() } catch { /* ignore */ }
  try {
    const keys = []
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (key && key.startsWith('sb-') && key.includes('-auth-token')) keys.push(key)
    }
    keys.forEach((key) => localStorage.removeItem(key))
  } catch { /* ignore */ }
}

export function useAuthState() {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(true)
  const [linkedUserIds, setLinkedUserIds] = useState([])
  const [linkedProfiles, setLinkedProfiles] = useState([])
  const [profileError, setProfileError] = useState(null)
  const profileRef = useRef(null)
  useEffect(() => { profileRef.current = profile }, [profile])

  const profileQueryKey = useCallback(
    (userId) => [...USER_PROFILE_QUERY_KEY, userId],
    []
  )

  const fetchProfileByUserId = useCallback(async (userId) => {
    const { data, error } = await supabase
      .from('profiles')
      .select(PROFILE_COLUMNS)
      .eq('id', userId)
      .maybeSingle()
    if (error) throw error
    return data || null
  }, [])

  // A monotonically increasing counter that lets us discard the result of a
  // previous `loadProfile` if a newer one has already started. Without this,
  // a slow first call (e.g. on flaky network) can resolve AFTER a faster
  // second call and overwrite the fresh profile with a stale one, or — much
  // worse — overwrite the new user's profile with the previous user's data
  // if a sign-out/sign-in happens mid-fetch.
  const loadGenRef = useRef(0)

  const loadProfile = useCallback(async (userId, { silent = false } = {}) => {
    if (!userId) {
      setProfile(null)
      setProfileError(null)
      setProfileLoading(false)
      return
    }

    const myGen = ++loadGenRef.current
    const isStale = () => loadGenRef.current !== myGen

    if (!silent) setProfileLoading(true)

    // Partner links are optional: if they fail, keep whatever we had (or
    // none) instead of failing the whole profile.
    const linksPromise = (async () => {
      const ids = await fetchLinkedUserIds(userId)
      const lp = ids.length > 0 ? await fetchLinkedProfiles(userId, ids) : []
      return { ids, lp }
    })().catch((err) => {
      console.warn('[Kosha] partner links failed to load', err)
      return null
    })

    try {
      const data = await queryClient.fetchQuery({
        queryKey: profileQueryKey(userId),
        queryFn: () => fetchProfileByUserId(userId),
      })
      if (isStale()) return
      if (!data) {
        setProfile(null)
        setProfileError(new Error('Profile not found'))
        setLinkedUserIds([])
        setLinkedProfiles([])
        queryClient.removeQueries({ queryKey: profileQueryKey(userId), exact: true })
        return
      }
      const previous = profileRef.current?.id === userId ? profileRef.current : null
      const links = (await linksPromise) || {
        ids: previous?.linkedUserIds || [],
        lp: previous?.linkedProfiles || [],
      }
      if (isStale()) return

      const fullData = { ...data, linkedUserIds: links.ids, linkedProfiles: links.lp, _lastFetched: Date.now() }

      setProfile(fullData)
      setProfileError(null)
      setLinkedUserIds(links.ids)
      setLinkedProfiles(links.lp)

      // Update cache with the full enriched profile
      queryClient.setQueryData(profileQueryKey(userId), fullData)
    } catch (err) {
      if (isStale()) return
      console.warn('[Kosha] loadProfile failed', err)
      // A failed refresh keeps the profile already on screen, or the last
      // cached copy.
      if (silent || profileRef.current?.id === userId) return
      const cached = queryClient.getQueryData(profileQueryKey(userId))
      if (cached?.id === userId) {
        setProfile(cached)
        setLinkedUserIds(cached.linkedUserIds || [])
        setLinkedProfiles(cached.linkedProfiles || [])
        return
      }
      setProfile(null)
      setProfileError(err)
      setLinkedUserIds([])
      setLinkedProfiles([])
    } finally {
      if (!isStale()) setProfileLoading(false)
    }
  }, [fetchProfileByUserId, profileQueryKey])


  // Keep a ref so the auth effect never needs loadProfile in its dep array.
  // This prevents the auth listener from being torn down & re-registered
  // mid-session when loadProfile's identity changes (which can briefly set
  // profile → null and trigger a profile-loading flash).
  const loadProfileRef = useRef(loadProfile)
  useEffect(() => { loadProfileRef.current = loadProfile }, [loadProfile])

  // After a failed first load, try again when the device reconnects or the
  // app comes back to the foreground.
  useEffect(() => {
    if (!profileError || !user?.id || typeof window === 'undefined') return undefined
    const retry = () => {
      if (document.visibilityState === 'hidden') return
      loadProfileRef.current(user.id)
    }
    window.addEventListener('online', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      document.removeEventListener('visibilitychange', retry)
    }
  }, [profileError, user?.id])

  useEffect(() => {
    let initialised = false
    let authSeq = 0
    // Remember the user id we last saw so we can detect identity changes.
    // SIGNED_IN fires both on a brand-new login (clear cache) and on some
    // silent token-refresh paths (keep cache, keep partner-view selection).
    // Comparing against this ref is what makes the difference.
    let lastSeenUserId = null

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, session) => {
        const mySeq = ++authSeq
        let u = session?.user ?? null

        if (event === 'INITIAL_SESSION') {
          // Offline after the access token expired, the refresh fails but the
          // stored session stays, so keep the user signed in and show the
          // cached data. supabase-js refreshes once the network is back, or
          // fires SIGNED_OUT if the session turns out to be dead.
          initialised = true
          if (!u) u = readStoredSessionUser()
          if (u && getCacheOwner() !== u.id) {
            await purgeAllUserScopedState()
            if (mySeq !== authSeq) return
          }
          if (u) setCacheOwner(u.id)
          setAuthUser(u)
          if (u) {
            setErrorReportingUser({ id: u.id })
            initActiveWallet(u.id)
            lastSeenUserId = u.id
          } else {
            clearActiveWallet()
          }
          setUser(u)
          setLoading(false)
          setProfileLoading(!!u)
          if (u) loadProfileRef.current(u.id)
          else {
            setProfile(null)
            setProfileLoading(false)
          }
          return
        }

        if (event === 'TOKEN_REFRESHED') {
          if (!u) return
          setAuthUser(u)
          setUser(u)
          lastSeenUserId = u.id
          const currentProfile = profileRef.current
          if (!currentProfile || (Date.now() - (currentProfile._lastFetched || 0) > 30000)) {
            loadProfileRef.current(u.id, { silent: true })
          }
          return
        }

        if (event === 'SIGNED_IN' || event === 'PASSWORD_RECOVERY') {
          // SIGNED_IN (and PASSWORD_RECOVERY, for a reset link) fires in
          // three different situations and each needs a different cache
          // discipline:
          //
          //   (a) Same user as before (silent token-refresh path):
          //       Do NOT clear anything — clearing here would drop the
          //       partner-view selection on every refresh.
          //
          //   (b) Different user than before in the same browser session
          //       (e.g. user A signed out then user B signed in without a
          //       page reload):
          //       Full purge. The SIGNED_OUT branch usually purged already,
          //       but doing it again is cheap and defensive.
          //
          //   (c) Fresh page load with no prior `lastSeenUserId`. On a cold
          //       start supabase-js can report SIGNED_IN before
          //       INITIAL_SESSION, so only purge when the persisted cache
          //       belongs to someone else (the previous user closed the tab
          //       without signing out and a different person signed in);
          //       otherwise the offline cache would be wiped on every launch.
          initialised = true
          const userChanged = !!u && lastSeenUserId && lastSeenUserId !== u.id
          const isFirstSignIn = !!u && !lastSeenUserId
          if (userChanged || (u && getCacheOwner() !== u.id)) {
            await purgeAllUserScopedState()
            if (mySeq !== authSeq) return
            clearErrorReportingUser()
          }
          if (u) setCacheOwner(u.id)
          if (u && !userChanged && !isFirstSignIn) {
            setAuthUser(u)
            setUser(u)
            lastSeenUserId = u.id
            setLoading(false)
            loadProfileRef.current(u.id, { silent: true })
            return
          }
          setAuthUser(u)
          if (u) {
            setErrorReportingUser({ id: u.id })
            initActiveWallet(u.id)
            lastSeenUserId = u.id
          }
          setUser(u)
          setLoading(false)
          setProfileLoading(!!u)
          if (u) loadProfileRef.current(u.id)
          else {
            setProfile(null)
            setProfileLoading(false)
          }
          return
        }

        if (event === 'SIGNED_OUT') {
          // Clear auth & active wallet BEFORE queryClient.clear() so
          // mounted useActiveWallet observers never re-seed the old user id.
          initialised = true
          loadGenRef.current++
          clearAuthUser()
          clearActiveWallet()
          setCacheOwner(null)
          clearAllPendingInvites()
          clearErrorReportingUser()
          lastSeenUserId = null
          setUser(null)
          setProfile(null)
          setProfileError(null)
          setLinkedUserIds([])
          setLinkedProfiles([])
          setProfileLoading(false)
          setLoading(false)
          await purgeAllUserScopedState()
          if (mySeq !== authSeq) return
          clearActiveWallet()
          return
        }

        if (event === 'USER_UPDATED') {
          setAuthUser(u)
          setUser(u)
          if (u) lastSeenUserId = u.id
          return
        }
      }
    )

    const safetyTimer = setTimeout(() => {
      if (!initialised) {
        console.warn('[Kosha] Auth INITIAL_SESSION did not fire within 3s. Releasing loading state.')
        const stored = readStoredSessionUser()
        initialised = true
        if (stored && getCacheOwner() === stored.id) {
          setAuthUser(stored)
          initActiveWallet(stored.id)
          lastSeenUserId = stored.id
          setUser(stored)
          setLoading(false)
          loadProfileRef.current(stored.id)
          return
        }
        setLoading(false)
        setProfileLoading(false)
        clearAuthUser()
        clearActiveWallet()
      }
    }, 3000)

    return () => {
      subscription.unsubscribe()
      clearTimeout(safetyTimer)
    }
  }, [])  // Intentionally empty: auth listener must register exactly once

  const signInWithGoogle = useCallback(async () => {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
    if (error) throw error
  }, [])

  const signInWithEmail = useCallback(async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(), password,
    })
    if (error) throw error
    return data
  }, [])

  const signUpWithEmail = useCallback(async (email, password) => {
    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(), password,
      options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
    })
    if (error) throw error
    return data
  }, [])

  const requestPasswordReset = useCallback(async (email) => {
    const { data, error } = await supabase.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      { redirectTo: `${window.location.origin}/login?reset=1` }
    )
    if (error) throw error
    return data
  }, [])

  const updatePassword = useCallback(async (newPassword) => {
    if (!newPassword || newPassword.length < 8) {
      throw new Error('Password must be at least 8 characters.')
    }
    const { data, error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) throw error
    return data
  }, [])

  const signOut = useCallback(async () => {
    let forceReload = false
    loadGenRef.current++
    // Flush any pending undoable deletes while the session and wallet are still valid.
    try {
      await flushAllUndoableDeletes()
    } catch (flushErr) {
      console.warn('[Kosha] Failed to flush pending deletes before sign-out', flushErr)
    }
    // Order matters here:
    //  1. Tell the server to revoke the session FIRST. If this fails
    //     (network drop) we still purge locally; the server-side session
    //     will be cleaned up the next time the user comes online via the
    //     SIGNED_OUT auth event.
    //  2. Then purge every device-local trace of the user (React Query
    //     memory, our `kosha:*` localStorage keys, and the Workbox
    //     service-worker caches that may hold this user's Supabase REST
    //     responses).
    //  3. Then clear in-memory React state.
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (session) {
        const { error } = await supabase.auth.signOut()
        if (error) {
          console.warn('[Kosha] server sign-out failed; removing the local session', error)
          removeLocalSupabaseSession()
          forceReload = true
        }
      }
    } catch (err) {
      console.warn('[Kosha] server sign-out failed; clearing local state anyway', err)
      removeLocalSupabaseSession()
      forceReload = true
    } finally {
      clearAuthUser()
      clearActiveWallet()
      setCacheOwner(null)
      clearAllPendingInvites()
      clearErrorReportingUser()
      setUser(null)
      setProfile(null)
      setProfileError(null)
      setLinkedUserIds([])
      setLinkedProfiles([])
      setProfileLoading(false)
      await purgeAllUserScopedState()
      let stillSignedIn = false
      try { stillSignedIn = !!getAuthUserId() } catch { stillSignedIn = false }
      if (!stillSignedIn) clearActiveWallet()
      if (forceReload && typeof window !== 'undefined') window.location.replace('/login')
    }
  }, [])

  const updateProfile = useCallback(async (updates) => {
    const userId = getAuthUserId()
    const myGen = ++loadGenRef.current
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', userId)
        .select(PROFILE_COLUMNS)
        .single()

      if (error) throw error
      if (loadGenRef.current !== myGen || getAuthUserId() !== userId) return data

      setProfile(prev => {
        const merged = { ...(prev || {}), ...data, _lastFetched: Date.now() }
        queryClient.setQueryData(profileQueryKey(userId), merged)
        return merged
      })
      return data
    } finally {
      if (loadGenRef.current === myGen) setProfileLoading(false)
    }
  }, [profileQueryKey])

  const updateDisplayName = useCallback(async (displayName) => {
    const userId = getAuthUserId()
    const trimmedName = String(displayName || '').trim()
    if (!trimmedName) throw new Error('Display name cannot be empty')

    const myGen = ++loadGenRef.current
    try {
      const { data, error } = await supabase
        .from('profiles')
        .update({ display_name: trimmedName })
        .eq('id', userId)
        .select(PROFILE_COLUMNS)
        .single()

      if (error) throw error
      if (loadGenRef.current !== myGen || getAuthUserId() !== userId) return data

      setProfile(prev => {
        const merged = { ...(prev || {}), ...data, _lastFetched: Date.now() }
        queryClient.setQueryData(profileQueryKey(userId), merged)
        return merged
      })
      return data
    } finally {
      if (loadGenRef.current === myGen) setProfileLoading(false)
    }
  }, [profileQueryKey])

  const reloadLinkedData = useCallback(
    () => (user?.id ? loadProfile(user.id) : Promise.resolve()),
    [user, loadProfile]
  )

  return {
    user, profile, loading, profileLoading, profileError,
    linkedUserIds, linkedProfiles,
    signInWithGoogle, signInWithEmail, signUpWithEmail,
    requestPasswordReset, updatePassword,
    signOut, updateProfile, updateDisplayName,
    reloadLinkedData,
  }
}
