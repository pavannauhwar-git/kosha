import { describe, it, expect, vi, afterEach } from 'vitest'
import { sanitizeRoute, sanitizeUrl, sanitizeUrlsInText, sanitizeSensitiveText } from '../../../../src/lib/urlSanitizer'
import { scrubTransaction, scrubSpan } from '../../../../src/lib/errorReporting'

const API = 'https://abc.supabase.co'

describe('sanitizeRoute', () => {
  it('redacts invite tokens in the path', () => {
    expect(sanitizeRoute('/join/abc123')).toBe('/join/<redacted>')
    expect(sanitizeRoute('/splitwise/join/xyz?tab=1')).toBe('/splitwise/join/<redacted>?tab=1')
  })

  it('redacts sensitive query params and drops the hash', () => {
    expect(sanitizeRoute('/auth?code=secret&next=%2F#access_token=t')).toBe('/auth?code=%3Credacted%3E&next=%2F')
  })

  it('redacts search text and any value it does not know', () => {
    expect(sanitizeRoute('/transactions?q=rent+25000&type=expense')).toBe('/transactions?q=%3Credacted%3E&type=expense')
    expect(sanitizeRoute('/loans?repaymentCounterparty=Ravi&repaymentAmount=5000'))
      .toBe('/loans?repaymentCounterparty=%3Credacted%3E&repaymentAmount=%3Credacted%3E')
  })

  it('leaves ordinary routes alone', () => {
    expect(sanitizeRoute('/transactions?month=2026-01')).toBe('/transactions?month=2026-01')
  })
})

describe('sanitizeUrl', () => {
  it('drops the whole query string of Supabase API calls', () => {
    const url = `${API}/rest/v1/transactions?select=*&or=(description.ilike.%25rent%25)`
    expect(sanitizeUrl(url)).toBe(`${API}/rest/v1/transactions`)
  })

  it('redacts invite tokens in absolute app URLs', () => {
    expect(sanitizeUrl('https://kosha.app/join/abc#x')).toBe('https://kosha.app/join/<redacted>')
  })

  it('keeps relative URLs relative', () => {
    expect(sanitizeUrl('/splitwise/join/abc')).toBe('/splitwise/join/<redacted>')
  })
})

describe('sanitizeUrlsInText', () => {
  it('sanitizes URLs inside a span description', () => {
    expect(sanitizeUrlsInText(`GET ${API}/rest/v1/transactions?or=(notes.ilike.%25doctor%25)`))
      .toBe(`GET ${API}/rest/v1/transactions`)
  })
})

describe('scrubTransaction', () => {
  it('scrubs the transaction name, request URL and fetch spans', () => {
    const event = scrubTransaction({
      transaction: '/join/abc123',
      request: { url: 'https://kosha.app/join/abc123' },
      spans: [{
        description: `GET ${API}/rest/v1/transactions?or=(description.ilike.%25rent%25)`,
        data: { url: `${API}/rest/v1/transactions`, 'http.query': '?or=(description.ilike.%25rent%25)', 'http.fragment': '#t' },
      }],
    })
    expect(event.transaction).toBe('/join/<redacted>')
    expect(event.request.url).toBe('https://kosha.app/join/<redacted>')
    expect(event.spans[0].description).toBe(`GET ${API}/rest/v1/transactions`)
    expect(event.spans[0].data).toEqual({ url: `${API}/rest/v1/transactions` })
  })

  it('leaves non-path transaction names readable', () => {
    expect(scrubTransaction({ transaction: 'pageload' }).transaction).toBe('pageload')
  })
})

describe('scrubSpan', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
    vi.restoreAllMocks()
  })

  it('scrubs streamed span names, segment names, URL attributes, and sensitive keys', () => {
    const span = scrubSpan({
      name: `GET ${API}/rest/v1/transactions?or=(description.ilike.%25rent%25)`,
      attributes: {
        'sentry.segment.name': '/join/abc123',
        'url.full': `${API}/rest/v1/transactions?select=*`,
        'http.query': '?or=(description.ilike.%25rent%25)',
        'http.fragment': '#t',
        'url.query': 'select=*&or=(description.ilike.%25rent%25)',
        'url.fragment': 't',
        authToken: 'secret',
      },
    })
    expect(span.name).toBe(`GET ${API}/rest/v1/transactions`)
    expect(span.attributes['sentry.segment.name']).toBe('/join/<redacted>')
    expect(span.attributes['url.full']).toBe(`${API}/rest/v1/transactions`)
    expect(span.attributes['http.query']).toBeUndefined()
    expect(span.attributes['http.fragment']).toBeUndefined()
    expect(span.attributes['url.query']).toBeUndefined()
    expect(span.attributes['url.fragment']).toBeUndefined()
    expect(span.attributes.authToken).toBe('[redacted]')
  })

  it('leaves non-path span names readable', () => {
    expect(scrubSpan({ name: 'pageload', attributes: {} }).name).toBe('pageload')
  })

  it('initializes Sentry v11 with beforeSendSpan and without deprecated transaction warnings', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.ingest.sentry.io/1')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const { initErrorReporting } = await import('../../../../src/lib/errorReporting')
    await initErrorReporting()

    const Sentry = await import('@sentry/react')
    const client = Sentry.getClient()
    expect(client).toBeDefined()
    const options = client.getOptions()
    expect(typeof options.beforeSendSpan).toBe('function')
    expect(options.beforeSendTransaction).toBeUndefined()
    expect(warnSpy).not.toHaveBeenCalledWith(expect.stringContaining('beforeSendTransaction'))

    const scrubbed = options.beforeSendSpan({
      name: '/splitwise/join/secretToken?tab=1',
      attributes: { 'url.full': `${API}/rest/v1/bills?select=*` },
    })
    expect(scrubbed.name).toBe('/splitwise/join/<redacted>?tab=1')
    expect(scrubbed.attributes['url.full']).toBe(`${API}/rest/v1/bills`)
  })

  it('scrubs tokens, invite links, and secrets in beforeSend error text while keeping stacktraces (M16)', async () => {
    vi.resetModules()
    vi.stubEnv('VITE_SENTRY_DSN', 'https://public@example.ingest.sentry.io/1')

    const { initErrorReporting } = await import('../../../../src/lib/errorReporting')
    await initErrorReporting()

    const Sentry = await import('@sentry/react')
    const options = Sentry.getClient().getOptions()
    const fakeStack = { frames: [{ filename: 'app.js', lineno: 42 }] }

    const scrubbed = options.beforeSend({
      message: 'Failed opening /splitwise/join/secret999 with split_token=abc123',
      transaction: '/join/walletSecret',
      exception: {
        values: [{
          value: 'Token error {"token":"xyz"} password=pw123',
          stacktrace: fakeStack,
        }],
      },
    })

    expect(scrubbed.message).not.toContain('secret999')
    expect(scrubbed.message).not.toContain('abc123')
    expect(scrubbed.transaction).toBe('/join/<redacted>')
    expect(scrubbed.exception.values[0].value).not.toContain('xyz')
    expect(scrubbed.exception.values[0].value).not.toContain('pw123')
    expect(scrubbed.exception.values[0].stacktrace).toBe(fakeStack)
  })
})

describe('sanitizeSensitiveText', () => {
  it('redacts invite links, query tokens, and JSON secrets', () => {
    expect(sanitizeSensitiveText('GET /join/tok123?invite=abc&code=999')).toBe('GET /join/<redacted>?<redacted>&<redacted>')
    expect(sanitizeSensitiveText('{"api_key":"secret"}')).toBe('{<redacted>}')
  })
})
