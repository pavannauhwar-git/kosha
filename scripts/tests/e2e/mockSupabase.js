export const TEST_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'e2e@kosha.local',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { full_name: 'Kosha E2E' },
  created_at: '2026-01-01T00:00:00.000Z',
}

function monthDateISO(day) {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(Math.min(day, 28)).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const SAMPLE_TRANSACTIONS = [
  {
    id: 'txn-e2e-1',
    user_id: TEST_USER.id,
    date: monthDateISO(1),
    created_at: '2026-01-01T09:00:00.000Z',
    type: 'income',
    amount: 120000,
    description: 'Monthly Salary',
    category: 'salary',
    investment_vehicle: null,
    is_repayment: false,
    payment_mode: 'bank_transfer',
    notes: null,
    is_recurring: false,
    recurrence: null,
    next_run_date: null,
    source_transaction_id: null,
    is_auto_generated: false,
    linked_split_expense_id: null,
    linked_split_settlement_id: null,
    linked_bill_id: null,
    linked_loan_id: null,
  },
  {
    id: 'txn-e2e-2',
    user_id: TEST_USER.id,
    date: monthDateISO(3),
    created_at: '2026-01-03T10:00:00.000Z',
    type: 'expense',
    amount: 28000,
    description: 'House Rent',
    category: 'housing',
    investment_vehicle: null,
    is_repayment: false,
    payment_mode: 'upi',
    notes: null,
    is_recurring: false,
    recurrence: null,
    next_run_date: null,
    source_transaction_id: null,
    is_auto_generated: false,
    linked_split_expense_id: null,
    linked_split_settlement_id: null,
    linked_bill_id: null,
    linked_loan_id: null,
  },
  {
    id: 'txn-e2e-3',
    user_id: TEST_USER.id,
    date: monthDateISO(5),
    created_at: '2026-01-05T11:00:00.000Z',
    type: 'investment',
    amount: 25000,
    description: 'Nifty 50 SIP',
    category: 'investment',
    investment_vehicle: 'Mutual Funds',
    is_repayment: false,
    payment_mode: 'bank_transfer',
    notes: null,
    is_recurring: false,
    recurrence: null,
    next_run_date: null,
    source_transaction_id: null,
    is_auto_generated: false,
    linked_split_expense_id: null,
    linked_split_settlement_id: null,
    linked_bill_id: null,
    linked_loan_id: null,
  },
]

export async function seedSessionAndTheme(page, { theme, authenticated = true }) {
  await page.addInitScript(({ user, activeTheme, isAuth }) => {
    window.localStorage.setItem('kosha-theme', activeTheme)
    if (!isAuth) return
    const session = {
      access_token: 'e2e-access-token',
      refresh_token: 'e2e-refresh-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user,
    }
    window.localStorage.setItem('sb-127-auth-token', JSON.stringify(session))
    window.localStorage.setItem('kosha-cache-owner', user.id)
  }, { user: TEST_USER, activeTheme: theme, isAuth: authenticated })
}

export async function installOfflineRoutes(page) {
  await page.routeWebSocket('**/realtime/v1/**', (ws) => {
    ws.onMessage((raw) => {
      try {
        const msg = JSON.parse(String(raw))
        if (msg?.event === 'heartbeat' || msg?.event === 'phx_join') {
          ws.send(JSON.stringify({
            topic: msg.topic,
            event: 'phx_reply',
            payload: { status: 'ok', response: {} },
            ref: msg.ref,
          }))
        }
      } catch {
        // Ignore non-JSON frames.
      }
    })
  })

  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())

    // Allow local app shell assets and in-memory blobs/data URLs.
    if (
      url.protocol === 'data:' ||
      url.protocol === 'blob:' ||
      url.hostname === '127.0.0.1' && url.port === '4173'
    ) {
      await route.continue()
      return
    }

    // Intercept Supabase Auth endpoints deterministically.
    if (url.pathname.startsWith('/auth/v1/')) {
      if (url.pathname === '/auth/v1/user') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(TEST_USER),
        })
        return
      }
      if (url.pathname === '/auth/v1/token') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            access_token: 'e2e-access-token',
            refresh_token: 'e2e-refresh-token',
            token_type: 'bearer',
            expires_in: 3600,
            expires_at: Math.floor(Date.now() / 1000) + 3600,
            user: TEST_USER,
          }),
        })
        return
      }
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      return
    }

    // Intercept Supabase RPC & REST endpoints offline.
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const rpcName = url.pathname.replace('/rest/v1/rpc/', '')
      let payload = []
      if (rpcName === 'get_running_balance') {
        payload = 185000
      } else if (rpcName === 'get_month_summary') {
        payload = [
          { type: 'income', is_repayment: false, category: null, investment_vehicle: null, total: 120000 },
          { type: 'expense', is_repayment: false, category: 'housing', investment_vehicle: null, total: 28000 },
          { type: 'investment', is_repayment: false, category: null, investment_vehicle: 'Mutual Funds', total: 25000 },
        ]
      } else if (rpcName === 'get_year_summary') {
        const currentMonth = new Date().getMonth() + 1
        payload = {
          monthly_data: [
            { month_num: currentMonth, income: 120000, repayments: 0, expense: 28000, investment: 25000 },
          ],
          category_data: { housing: 28000 },
          vehicle_data: { 'Mutual Funds': 25000 },
          totals: { income: 120000, repayments: 0, expense: 28000, investment: 25000, count: 3 },
          top5_expenses: [
            { description: 'Rent', category: 'housing', amount: 28000 },
          ],
        }
      } else if (rpcName === 'generate_recurring_transactions') {
        payload = 0
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      })
      return
    }

    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.replace('/rest/v1/', '')
      const accept = request.headers().accept || ''
      const prefer = request.headers().prefer || ''
      const isSingleObject = accept.includes('application/vnd.pgrst.object+json')
      const wantsCount = prefer.includes('count=exact')

      let rows = []
      if (table === 'profiles') {
        rows = [{ id: TEST_USER.id, display_name: 'Kosha E2E', avatar_url: null, onboarded: true }]
      } else if (table === 'transactions') {
        rows = SAMPLE_TRANSACTIONS
      }

      if (request.method() === 'HEAD') {
        await route.fulfill({
          status: 200,
          headers: {
            'content-range': rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '*/0',
          },
          body: '',
        })
        return
      }

      const headers = wantsCount
        ? { 'content-range': rows.length > 0 ? `0-${rows.length - 1}/${rows.length}` : '*/0' }
        : {}

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers,
        body: JSON.stringify(isSingleObject ? (rows[0] ?? null) : rows),
      })
      return
    }

    // Never allow stray external network requests during offline visual tests.
    await route.abort()
  })
}
