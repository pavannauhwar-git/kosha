// @ts-ignore
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.99.1'

declare const Deno: any;

// Maximum payload size we accept. The endpoint only expects a `reportId`
// (~50 bytes) — 16 KB is generous and protects against accidental floods.
const MAX_BODY_BYTES = 16 * 1024
const WEBHOOK_TIMEOUT_MS = 5000

// Slack treats `<…>` as links and mentions (`<!channel>`); escaping the
// three control characters makes user text render as plain text.
function escapeSlack(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// Neutralize masked Discord markdown links `[text](url)` and `@everyone` / role
// mentions alongside `allowed_mentions: { parse: [] }`.
function escapeDiscord(value: unknown): string {
  return String(value ?? '')
    .replace(/@/g, '@\u200B')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
}

// CORS — pin allowed origins via the `ALLOWED_ORIGINS` function secret
// (comma-separated list, e.g. "https://app.example.com,https://staging.example.com").
// Falls back to "*" with a warning when not configured, so existing deploys
// don't break the moment this file ships. Pin it in production.
const allowedOriginsEnv = Deno.env.get('ALLOWED_ORIGINS')
const allowedOrigins: string[] | null = allowedOriginsEnv
  ? allowedOriginsEnv.split(',').map((o: string) => o.trim()).filter(Boolean)
  : null

if (!allowedOrigins) {
  console.warn('[bug-report-notify] ALLOWED_ORIGINS not set — falling back to wildcard CORS. Pin this in production.')
}

function resolveCorsOrigin(req: Request): string | null {
  const origin = req.headers.get('origin') || ''
  if (!allowedOrigins) return '*'
  if (allowedOrigins.includes(origin)) return origin
  // Unknown origin: omit Access-Control-Allow-Origin so browsers block the response.
  return null
}

function corsHeaders(req: Request): Record<string, string> {
  const allowOrigin = resolveCorsOrigin(req)
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  }
  if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin
  return headers
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json',
    },
  })
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders(req) })
  }

  // Reject anything but POST early — preserves the function's contract and
  // gives us a cheap rate-limit-style cutoff.
  if (req.method !== 'POST') {
    return json(req, { ok: false, error: 'method_not_allowed' }, 405)
  }

  // Body-size guard. Content-Length is advisory (absent on HTTP/1.1 chunked
  // and HTTP/2 streamed bodies), so we ALSO cap the bytes we actually read by
  // streaming the body and aborting once the running total exceeds the limit.
  const contentLength = Number(req.headers.get('content-length') || 0)
  if (contentLength > MAX_BODY_BYTES) {
    return json(req, { ok: false, error: 'payload_too_large' }, 413)
  }

  try {
    let parsedBody: any
    try {
      const reader = req.body?.getReader()
      if (!reader) {
        return json(req, { ok: false, error: 'invalid_json' }, 400)
      }
      const chunks: Uint8Array[] = []
      let received = 0
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) {
          received += value.byteLength
          if (received > MAX_BODY_BYTES) {
            await reader.cancel().catch(() => {})
            return json(req, { ok: false, error: 'payload_too_large' }, 413)
          }
          chunks.push(value)
        }
      }
      const merged = new Uint8Array(received)
      let offset = 0
      for (const chunk of chunks) {
        merged.set(chunk, offset)
        offset += chunk.byteLength
      }
      const bodyText = new TextDecoder().decode(merged)
      parsedBody = JSON.parse(bodyText)
    } catch {
      return json(req, { ok: false, error: 'invalid_json' }, 400)
    }

    const reportId = parsedBody?.reportId
    if (!reportId) return json(req, { ok: false, error: 'reportId is required' }, 400)
    if (typeof reportId !== 'string') return json(req, { ok: false, error: 'reportId must be a string' }, 400)

    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(reportId)) return json(req, { ok: false, error: 'invalid reportId format' }, 400)

    const authHeader = req.headers.get('authorization')
    if (!authHeader) return json(req, { ok: false, error: 'unauthorized' }, 401)

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')

    if (!supabaseUrl || !serviceRoleKey || !anonKey) {
      // Don't leak which credentials are missing to the client.
      console.error('[bug-report-notify] missing function env: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / SUPABASE_ANON_KEY')
      return json(req, { ok: false, error: 'internal' }, 500)
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    })

    const { data: { user }, error: userError } = await userClient.auth.getUser()
    if (userError || !user) return json(req, { ok: false, error: 'unauthorized' }, 401)

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    })

    const { data: report, error: reportError } = await admin
      .from('bug_reports')
      .select('id, title, description, severity, priority, route, user_id, app_version, created_at, screenshot_path, occurrence_count, notified_at')
      .eq('id', reportId)
      .single()

    if (reportError) {
      if (reportError.code === 'PGRST116') {
        return json(req, { ok: false, error: 'not_found' }, 404)
      }
      console.error('[bug-report-notify] report lookup failed', reportError)
      return json(req, { ok: false, error: 'internal' }, 500)
    }

    if (report.user_id !== user.id) return json(req, { ok: false, error: 'forbidden' }, 403)

    // Idempotence: if the report has already been notified, don't fire the
    // webhook again. Without this guard, a user could call the endpoint
    // repeatedly for their own report and spam the Slack/Discord channel.
    if (report.notified_at) {
      return json(req, { ok: true, skipped: true, reason: 'already_notified' })
    }

    const webhookUrl = Deno.env.get('BUG_REPORT_WEBHOOK_URL')
    if (!webhookUrl) {
      return json(req, { ok: true, skipped: true, reason: 'no_webhook' })
    }

    let parsedWebhookUrl: URL
    try {
      parsedWebhookUrl = new URL(webhookUrl)
    } catch {
      console.error('[bug-report-notify] BUG_REPORT_WEBHOOK_URL is not a valid URL')
      return json(req, { ok: false, error: 'internal' }, 500)
    }
    if (parsedWebhookUrl.protocol !== 'https:') {
      console.error('[bug-report-notify] BUG_REPORT_WEBHOOK_URL must use https')
      return json(req, { ok: false, error: 'internal' }, 500)
    }

    let screenshotUrl: string | null = null
    // Only sign files inside the reporter's own folder.
    if (typeof report?.screenshot_path === 'string' && report.screenshot_path.startsWith(`${user.id}/`)) {
      // Shorter signed URL — the previous 7-day TTL outlived the average
      // bug-triage cycle and persisted in Slack/Discord history. 48h is
      // long enough to triage but short enough to age out of public chat
      // logs quickly.
      const { data: signed, error: signedError } = await admin.storage
        .from('bug-reports')
        .createSignedUrl(report.screenshot_path, 60 * 60 * 48)

      if (!signedError && signed?.signedUrl) {
        screenshotUrl = signed.signedUrl
      }
    }

    const discordHosts = new Set(['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'])
    const isDiscord =
      discordHosts.has(parsedWebhookUrl.hostname.toLowerCase()) &&
      parsedWebhookUrl.pathname.startsWith('/api/webhooks/')
    const clean = (value: unknown) => (isDiscord ? escapeDiscord(value) : escapeSlack(value))

    const textLines = [
      `New bug report (#${report.id})`,
      `Title: ${clean(report.title)}`,
      `Severity/Priority: ${report.severity} / ${report.priority}`,
      `Route: ${clean(report.route || 'n/a')}`,
      `Occurrences: ${report.occurrence_count || 1}`,
      `App: ${clean(report.app_version || 'n/a')}`,
      screenshotUrl ? `Screenshot: ${screenshotUrl}` : null,
      `Description: ${clean(report.description)}`,
    ].filter(Boolean)

    const text = textLines.join('\n')

    const payload = isDiscord
      // `parse: []` stops "@everyone", "@here" and role/user pings in report text.
      ? { content: text.slice(0, 2000), allowed_mentions: { parse: [] } }
      : {
        text,
        reportId: report.id,
        severity: report.severity,
        priority: report.priority,
        route: escapeSlack(report.route || 'n/a'),
        screenshotUrl,
      }

    // Claim the report BEFORE sending the webhook. We do this with a
    // conditional update (`notified_at IS NULL`) — if the row count is 0,
    // a concurrent request already claimed it and we should not send
    // another webhook. This is the same pattern Postgres advisory locks
    // would give us, but with a single SQL round-trip.
    const claimedAt = new Date().toISOString()
    const { data: claimed, error: claimError } = await admin
      .from('bug_reports')
      .update({ notified_at: claimedAt })
      .eq('id', report.id)
      .is('notified_at', null)
      .select('id')

    if (claimError) {
      console.error('[bug-report-notify] claim update failed', claimError)
      return json(req, { ok: false, error: 'internal' }, 500)
    }

    if (!claimed || claimed.length === 0) {
      // Another concurrent call won the race. Treat as success.
      return json(req, { ok: true, skipped: true, reason: 'already_notified' })
    }

    const releaseClaim = async () => {
      try {
        const { error: releaseError } = await admin
          .from('bug_reports')
          .update({ notified_at: null })
          .eq('id', report.id)
          .eq('notified_at', claimedAt)
        if (releaseError) {
          console.error('[bug-report-notify] releaseClaim failed', releaseError)
        }
      } catch (releaseErr) {
        console.error('[bug-report-notify] releaseClaim threw', releaseErr)
      }
    }

    let webhookRes: Response
    try {
      webhookRes = await fetch(parsedWebhookUrl.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(WEBHOOK_TIMEOUT_MS),
      })
    } catch (fetchError) {
      // Timeout or network failure: roll back the claim so a retry can fire.
      console.error('[bug-report-notify] webhook request failed', fetchError)
      await releaseClaim()
      return json(req, { ok: false, error: 'internal' }, 502)
    }

    if (!webhookRes.ok) {
      // Roll back the claim so a future retry can fire the webhook.
      const body = await webhookRes.text().catch(() => '')
      console.error(`[bug-report-notify] webhook returned ${webhookRes.status}`, body)
      await releaseClaim()
      return json(req, { ok: false, error: 'internal' }, 502)
    }

    return json(req, { ok: true })
  } catch (error) {
    // Never echo raw error messages to the client — they can leak DB
    // constraint names, internal IDs, or upstream webhook response bodies.
    console.error('[bug-report-notify] unhandled error', error)
    return json(req, { ok: false, error: 'internal' }, 500)
  }
})
