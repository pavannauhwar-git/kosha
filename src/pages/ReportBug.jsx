import { useEffect, useMemo, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Check, Copy, House, SignIn } from '@phosphor-icons/react'
import { useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../context/AuthContext'
import PageBackHeaderPage from '../components/layout/PageBackHeaderPage'
import {
  buildFingerprint,
  parseTags,
  formatReportedScreen,
  fileSizeLabel,
  compressImage,
  RUNTIME_PREFILL_KEY,
} from '../lib/bugReportUtils'
import { isValidImageMagicBytes } from '../lib/imageResize'
import Button from '../components/ui/Button'
import Input from '../components/ui/Input'
import Switch from '../components/ui/Switch'
import { useAppToast } from '../context/ToastContext'
import { copyToClipboard } from '../lib/share'
import { sanitizeRoute } from '../lib/urlSanitizer'
import { useAppMutation } from '../hooks/useAppMutation'

const SEVERITIES = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
]

export default function ReportBug() {
  const { user } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()

  const searchParams = new URLSearchParams(location.search)
  const source = location.state?.source || searchParams.get('source') || 'direct'
  const returnTo = location.state?.returnTo || null
  const initialReportedRouteRaw = location.state?.reportedRoute || searchParams.get('route') || returnTo || null
  const initialReportedRoute = String(initialReportedRouteRaw || '').trim() || (source === 'profile-menu' ? '/' : null)

  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [steps, setSteps] = useState('')
  const [tagsInput, setTagsInput] = useState('')
  const [reporterEmail, setReporterEmail] = useState(user?.email || '')
  const [screenshot, setScreenshot] = useState(null)
  const [severity, setSeverity] = useState('medium')
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true)
  const [saving, setSaving] = useState(false)
  const submittingRef = useRef(false)
  const screenshotInputRef = useRef(null)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(null)
  const [copiedRef, setCopiedRef] = useState(false)
  const [contextRoute, setContextRoute] = useState(initialReportedRoute)
  const { pushToast } = useAppToast()

  const submitBugReportMutation = useAppMutation(
    async (payload) => {
      const { data, error } = await supabase.rpc('submit_bug_report', payload).single()
      if (error) throw error
      return data
    },
    { context: 'reportBug:submit' }
  )

  const parsedTags = useMemo(() => parseTags(tagsInput), [tagsInput])
  const displayReportedScreen = useMemo(() => formatReportedScreen(contextRoute), [contextRoute])
  const homePath = user ? '/' : '/login'

  useEffect(() => {
    setReporterEmail(user?.email || '')
  }, [user?.email])

  const copyRefTimerRef = useRef(null)
  useEffect(() => () => {
    if (copyRefTimerRef.current) {
      clearTimeout(copyRefTimerRef.current)
      copyRefTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    let prefill = location.state?.prefill || null

    if (!prefill && source === 'runtime-error') {
      try {
        const raw = sessionStorage.getItem(RUNTIME_PREFILL_KEY)
        prefill = raw ? JSON.parse(raw) : null
      } catch {
        prefill = null
      } finally {
        try {
          sessionStorage.removeItem(RUNTIME_PREFILL_KEY)
        } catch {
          // Ignore cleanup errors.
        }
      }
    }

    if (!prefill) return

    if (prefill.title) setTitle(prev => prev || String(prefill.title).slice(0, 160))
    if (prefill.description) setDescription(prev => prev || String(prefill.description).slice(0, 1500))
    if (prefill.steps) setSteps(prev => prev || String(prefill.steps).slice(0, 2000))
    if (prefill.tagsInput) setTagsInput(prev => prev || String(prefill.tagsInput))
    if (prefill.reportedRoute) {
      const normalizedRoute = String(prefill.reportedRoute || '').trim()
      if (normalizedRoute) setContextRoute(normalizedRoute)
    }
    if (typeof prefill.includeDiagnostics === 'boolean') setIncludeDiagnostics(prefill.includeDiagnostics)
    if (SEVERITIES.some(s => s.id === prefill.severity)) {
      setSeverity(prefill.severity)
    }
  }, [location.state?.prefill, source])

  function goDashboard() {
    navigate(homePath, { replace: true })
  }

  function handleBack() {
    if (source === 'runtime-error') {
      goDashboard()
      return
    }
    if (returnTo) {
      navigate(returnTo, { replace: true })
      return
    }
    if (window.history.length > 1) {
      navigate(-1)
      return
    }
    goDashboard()
  }

  async function uploadScreenshot() {
    if (!screenshot || !user?.id) return null

    const prepared = await compressImage(screenshot)
    const contentType = prepared?.type || screenshot.type || 'image/jpeg'
    const ext = contentType === 'image/png'
      ? 'png'
      : contentType === 'image/webp'
        ? 'webp'
        : contentType === 'image/jpeg'
          ? 'jpg'
          : (screenshot.name?.split('.').pop() || 'jpg').toLowerCase()
    const path = `${user.id}/${Date.now()}-${crypto.randomUUID()}.${ext}`

    const { error: uploadError } = await supabase.storage
      .from('bug-reports')
      .upload(path, prepared, {
        cacheControl: '3600',
        upsert: false,
        contentType,
      })

    if (uploadError) throw uploadError
    return path
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (saving || submittingRef.current) return
    setError('')

    if (!user?.id) {
      setError('Please sign in to submit a bug report.')
      return
    }

    const cleanTitle = title.trim()
    const cleanDescription = description.trim()
    const cleanSteps = steps.trim()
    const cleanEmail = reporterEmail.trim()

    if (!cleanTitle) return setError('Please add a short bug title.')
    if (!cleanDescription) return setError('Please describe what went wrong.')
    if (cleanEmail && !/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      return setError('Please enter a valid contact email or leave it empty.')
    }

    const routeForReport = sanitizeRoute(contextRoute || `${location.pathname}${location.search || ''}`)
    const appVersion = import.meta.env.VITE_APP_VERSION || `web-${import.meta.env.MODE || 'prod'}`
    const fingerprint = buildFingerprint({
      route: routeForReport,
      severity,
      title: cleanTitle,
      description: cleanDescription,
    })

    const environment = includeDiagnostics
      ? {
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        pixelRatio: window.devicePixelRatio || 1,
        platform: navigator.platform,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        online: navigator.onLine,
      }
      : null

    const diagnostics = includeDiagnostics
      ? {
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        language: navigator.language,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        viewport: `${window.innerWidth}x${window.innerHeight}`,
        source,
      }
      : null

    submittingRef.current = true
    setSaving(true)
    let screenshotPath = null
    let reportSubmitted = false
    try {
      if (screenshot) {
        let timedOut = false
        let timeoutId = null
        try {
          const uploadPromise = uploadScreenshot()
          uploadPromise.then((uploadedPath) => {
            if (timedOut && uploadedPath) {
              void supabase.storage.from('bug-reports').remove([uploadedPath]).catch(() => {})
            }
          }).catch((err) => {
            console.warn('[Kosha] Screenshot upload failed in background after timeout', err)
          })

          screenshotPath = await Promise.race([
            uploadPromise,
            new Promise((_, reject) => {
              timeoutId = setTimeout(() => {
                timedOut = true
                reject(new Error('SCREENSHOT_TIMEOUT'))
              }, 10_000)
            }),
          ])
        } catch (uploadError) {
          const timeout = String(uploadError?.message || '').includes('SCREENSHOT_TIMEOUT')
          pushToast(
            timeout
              ? 'Screenshot upload timed out. Report submitted without image.'
              : 'Could not upload screenshot. Report submitted without image.'
          )
          screenshotPath = null
        } finally {
          if (timeoutId !== null) clearTimeout(timeoutId)
        }
      }

      const data = await submitBugReportMutation.mutateAsync({
        p_title: cleanTitle,
        p_description: cleanDescription,
        p_steps: cleanSteps || null,
        p_severity: severity,
        p_route: routeForReport,
        p_app_version: appVersion,
        p_diagnostics: diagnostics,
        p_environment: environment,
        p_screenshot_path: screenshotPath,
        p_reporter_email: cleanEmail || null,
        p_fingerprint: fingerprint,
        p_tags: parsedTags,
      })
      reportSubmitted = true

      const reportId = data?.report_id
      const isDuplicate = Boolean(data?.is_duplicate)
      const occurrenceCount = Number(data?.occurrence_count || 1)

      if (reportId) {
        void supabase.functions.invoke('bug-report-notify', {
          body: { reportId },
        }).catch(() => { })
      }

      setSubmitted({ id: reportId, isDuplicate, occurrenceCount })
    } catch (e2) {
      if (screenshotPath && !reportSubmitted) {
        void supabase.storage.from('bug-reports').remove([screenshotPath]).catch(() => {})
      }
      setError(e2.message || 'Could not submit the bug report. Please try again.')
    } finally {
      submittingRef.current = false
      setSaving(false)
    }
  }

  async function handleCopyReference() {
    if (!submitted?.id) return
    const res = await copyToClipboard(String(submitted.id))
    if (res.success) {
      setCopiedRef(true)
      if (copyRefTimerRef.current) clearTimeout(copyRefTimerRef.current)
      copyRefTimerRef.current = setTimeout(() => {
        copyRefTimerRef.current = null
        setCopiedRef(false)
      }, 1500)
    }
  }

  return (
    <PageBackHeaderPage
      title="Report Bug"
      onBack={handleBack}
      rightSlot={(
        <button
          type="button"
          onClick={goDashboard}
          className="w-9 h-9 rounded-pill flex items-center justify-center bg-kosha-surface-2 transition-[transform,background-color] duration-200 ease-[var(--ds-spring-fast)] active:scale-95 active:bg-kosha-border"
          aria-label="Go to dashboard"
        >
          <House size={16} className="text-ink-2" />
        </button>
      )}
      contentClassName={submitted ? 'page page--no-nav min-h-0' : 'page page--with-bar min-h-0'}
    >

      <div className="page-stack">
        {submitted ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="card p-4"
          >
            <div className="w-11 h-11 rounded-xl bg-income-bg text-income-text border border-income-border flex items-center justify-center mb-4">
              <Check size={18} />
            </div>
            <h2 className="text-[20px] leading-tight font-bold text-ink tracking-tight">
              {submitted.isDuplicate ? 'Matched an existing report' : 'Report submitted'}
            </h2>
            <p className="text-label text-ink-2 mt-2">
              {submitted.isDuplicate
                ? `We linked your report to an existing issue and incremented occurrences to ${submitted.occurrenceCount}.`
                : 'Thank you for reporting this. We will investigate it quickly.'}
            </p>

            <div className="mt-4 mini-panel p-3">
              <p className="text-caption text-ink-3">Reference</p>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <p className="font-mono text-[13px] text-ink">#{submitted.id}</p>
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<Copy size={13} />}
                  onClick={handleCopyReference}
                >
                  {copiedRef ? 'Copied' : 'Copy ID'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4">
              <Button
                variant="secondary"
                size="md"
                fullWidth
                onClick={handleBack}
              >
                Done
              </Button>
              <Button
                variant="primary"
                size="md"
                fullWidth
                onClick={goDashboard}
              >
                Go to dashboard
              </Button>
            </div>
          </motion.div>
        ) : (
          <>
            <div className="fade-up fade-up-1 card p-0 overflow-hidden">
              <div className="px-4 py-5 bg-kosha-card-header border-b border-kosha-border flex items-center justify-between gap-4">
                <div className="flex flex-col items-start text-left min-w-0">
                  <p className="text-[22px] font-bold text-ink tracking-tight leading-tight truncate">Help us fix this</p>
                  <p className="text-[12px] text-ink-3 mt-1 leading-relaxed">
                    Share what broke, what you expected, and a screenshot if possible.
                  </p>
                </div>
                <img src="/illustrations/report_bug.webp" alt="Report Bug" className="w-24 sm:w-40 h-auto object-contain illustration shrink-0" />
              </div>
              {displayReportedScreen && (
                <div className="px-4 py-3 bg-kosha-surface border-t border-kosha-border">
                  <p className="text-[11px] text-ink-3">
                    Reported on <span className="font-mono text-ink-2">{displayReportedScreen}</span>
                  </p>
                </div>
              )}
            </div>

            <form id="report-bug-form" onSubmit={handleSubmit} className="fade-up fade-up-2 space-y-3">
              <Input
                label="Title"
                name="bug-title"
                placeholder="Bug title"
                value={title}
                maxLength={160}
                disabled={saving}
                onChange={e => setTitle(e.target.value)}
              />

              <Input
                label="What happened"
                type="textarea"
                id="bug-description"
                name="bug-description"
                placeholder="What happened?"
                value={description}
                disabled={saving}
                onChange={e => setDescription(e.target.value)}
                maxLength={4000}
                style={{ minHeight: '112px' }}
              />

              <Input
                label="Steps to reproduce (optional)"
                type="textarea"
                id="bug-steps"
                name="bug-steps"
                placeholder="Steps to reproduce (optional)"
                value={steps}
                disabled={saving}
                onChange={e => setSteps(e.target.value)}
                maxLength={4000}
                style={{ minHeight: '86px' }}
              />

              <Input
                label="Contact email (optional)"
                type="email"
                name="bug-email"
                placeholder="Contact email (optional)"
                value={reporterEmail}
                disabled={saving}
                onChange={e => setReporterEmail(e.target.value)}
              />

              <Input
                label="Tags (optional)"
                name="bug-tags"
                placeholder="Tags (optional, comma-separated: ui, crash, chart)"
                value={tagsInput}
                disabled={saving}
                onChange={e => setTagsInput(e.target.value)}
                helperText="Comma-separated tags help grouping and triage."
              />

              {parsedTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {parsedTags.map(tag => (
                    <span
                      key={tag}
                      className="text-[11px] font-semibold text-ink-2 bg-kosha-surface-2 border border-kosha-border px-2 py-0.5 rounded-pill"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="mini-panel p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-ink">Screenshot (optional)</p>
                    {screenshot ? (
                      <p className="text-[11px] text-ink-3 truncate">
                        {screenshot.name} · {fileSizeLabel(screenshot.size)}
                      </p>
                    ) : (
                      <p className="text-[11px] text-ink-3">Attach a screenshot to speed up triage.</p>
                    )}
                  </div>
                  <label className={`shrink-0 px-3 py-1.5 mini-panel text-label font-semibold text-ink transition-colors ${saving ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:bg-kosha-surface-2'}`}>
                    {screenshot ? 'Replace' : 'Attach'}
                    <input
                      ref={screenshotInputRef}
                      type="file"
                      name="bug-screenshot"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      disabled={saving}
                      onChange={async e => {
                        const file = e.target.files?.[0]
                        if (file) {
                          const valid = await isValidImageMagicBytes(file)
                          if (!valid) {
                            setError('Selected file is not a valid image format.')
                            setScreenshot(null)
                            e.target.value = ''
                            return
                          }
                          setError('')
                        }
                        setScreenshot(file || null)
                      }}
                    />
                  </label>
                </div>
                {screenshot && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      setScreenshot(null)
                      if (screenshotInputRef.current) screenshotInputRef.current.value = ''
                    }}
                    className="mt-2 text-[11px] font-semibold text-expense-text disabled:opacity-50"
                  >
                    Remove screenshot
                  </button>
                )}
              </div>

              <div>
                <p id="bug-severity-label" className="text-caption text-ink-3 mb-2">Severity</p>
                <div className="flex gap-2" role="group" aria-labelledby="bug-severity-label">
                  {SEVERITIES.map(s => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={saving}
                      aria-pressed={severity === s.id}
                      onClick={() => setSeverity(s.id)}
                      className={`px-3 py-1.5 rounded-pill text-label font-semibold border transition-colors disabled:opacity-50
                          ${severity === s.id
                          ? 'bg-brand-container text-on-brand-container border-brand/20'
                          : 'bg-kosha-surface text-ink-3 border-kosha-border'}`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="w-full flex items-center justify-between px-3 py-2.5 mini-panel">
                <span className="text-[14px] font-medium text-ink">Include diagnostics</span>
                <Switch
                  aria-label="Include diagnostics"
                  checked={includeDiagnostics}
                  disabled={saving}
                  onChange={(e) => setIncludeDiagnostics(e.target.checked)}
                />
              </div>

              <p className="text-[11px] text-ink-3 -mt-1">
                Diagnostics add your browser, device type, language, timezone and screen size. Without them only the page you came from is sent. No financial entries, location coordinates or personal identity fields are attached.
              </p>
              <p className="text-[11px] text-ink-3">
                The title, description, page and screenshot are posted to the developer&apos;s private bug-report chat. Your contact email is stored with the report but is not posted to the chat.
              </p>

              {error && <p className="text-sm text-expense-text" role="alert" aria-live="polite">{error}</p>}
            </form>
          </>
        )}
      </div>

      {/* ── Bottom action bar ──────────────────────────────────────── */}
      {!submitted && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-kosha-border bg-kosha-bg/95 backdrop-blur-md">
          <div
            className="app-topbar-inner pt-3 grid grid-cols-2 gap-2"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}
          >
            <Button
              variant="secondary"
              size="md"
              fullWidth
              disabled={saving}
              onClick={goDashboard}
            >
              Go to dashboard
            </Button>

            {user ? (
              <Button
                variant="primary"
                size="md"
                fullWidth
                type="submit"
                form="report-bug-form"
                disabled={saving}
                loading={saving}
              >
                {saving ? 'Submitting…' : 'Submit report'}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="md"
                fullWidth
                icon={<SignIn size={15} />}
                onClick={() => navigate('/login', { state: { from: '/report-bug' } })}
              >
                Sign in to report
              </Button>
            )}
          </div>
        </div>
      )}

    </PageBackHeaderPage>
  )
}
