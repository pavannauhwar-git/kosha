import { test, expect } from '@playwright/test'
import { installOfflineRoutes, seedSessionAndTheme } from './mockSupabase.js'

function isDarkProject(testInfo) {
  return testInfo.project.name.endsWith('-dark')
}

function isDesktopProject(testInfo) {
  return testInfo.project.name.startsWith('desktop-')
}

async function assertNoHorizontalOverflow(page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth)
}

async function assertThemeClass(page, expectDark) {
  const hasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  expect(hasDark).toBe(expectDark)
}

async function captureScreenshot(page, testInfo, name) {
  await page.screenshot({
    path: `test-results/screenshots/${testInfo.project.name}/${name}.png`,
    fullPage: false,
  })
}

function attachErrorCollector(page) {
  const errors = []
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`)
  })
  return errors
}

test.describe('Kosha visual & mobile verification', () => {
  test('public routes (/login and /about) render without overflow or errors', async ({ page }, testInfo) => {
    const errors = attachErrorCollector(page)
    const dark = isDarkProject(testInfo)

    await installOfflineRoutes(page)
    await seedSessionAndTheme(page, { theme: dark ? 'dark' : 'light', authenticated: false })

    await page.goto('/login')
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    await assertThemeClass(page, dark)
    await assertNoHorizontalOverflow(page)
    await captureScreenshot(page, testInfo, 'login')

    await page.goto('/about')
    await expect(page.getByText('Capture once')).toBeVisible()
    await assertThemeClass(page, dark)
    await assertNoHorizontalOverflow(page)

    if (isDesktopProject(testInfo)) {
      const backBtn = page.getByRole('button', { name: 'Go back' })
      const firstCard = page.locator('.page .card').first()
      const backBox = await backBtn.boundingBox()
      const cardBox = await firstCard.boundingBox()
      expect(backBox).not.toBeNull()
      expect(cardBox).not.toBeNull()
      // Top bar back button aligns cleanly with the page card left edge.
      expect(Math.abs(backBox.x - cardBox.x)).toBeLessThan(16)
    }

    await captureScreenshot(page, testInfo, 'about')
    expect(errors).toEqual([])
  })

  test('dashboard, one-tap bottom nav, FAB gutter placement, and core tabs render cleanly', async ({ page }, testInfo) => {
    const errors = attachErrorCollector(page)
    const dark = isDarkProject(testInfo)
    const desktop = isDesktopProject(testInfo)

    await installOfflineRoutes(page)
    await seedSessionAndTheme(page, { theme: dark ? 'dark' : 'light', authenticated: true })

    await page.goto('/')
    const heroCard = page.locator('.card-hero').first()
    await expect(heroCard).toBeVisible()
    await expect(heroCard.getByText('Earned')).toBeVisible()
    await expect(heroCard.getByText('Spent')).toBeVisible()
    await expect(heroCard.getByText('Invested')).toBeVisible()
    await assertThemeClass(page, dark)
    await assertNoHorizontalOverflow(page)

    // Verify FAB stays in the right gutter on wide desktop and above bottom nav on mobile.
    const fab = page.getByRole('button', { name: 'Add transaction' })
    await expect(fab).toBeVisible()
    const fabBox = await fab.boundingBox()
    expect(fabBox).not.toBeNull()
    if (desktop) {
      const heroBox = await heroCard.boundingBox()
      expect(heroBox).not.toBeNull()
      expect(fabBox.x).toBeGreaterThanOrEqual(heroBox.x + heroBox.width - 2)
    } else {
      const navBox = await page.locator('.nav-float-wrap').boundingBox()
      expect(navBox).not.toBeNull()
      expect(fabBox.y + fabBox.height).toBeLessThanOrEqual(navBox.y + 4)
    }

    await captureScreenshot(page, testInfo, 'dashboard')

    // One-tap BottomNav navigation: Home -> Activity -> Monthly -> Obligations -> Home.
    const activateTab = async (label) => {
      const tab = page.locator('.nav-float').getByRole('button', { name: label, exact: true })
      if (testInfo.project.use.hasTouch) {
        await tab.tap()
      } else {
        await tab.click()
      }
    }

    await activateTab('Activity')
    await expect(page).toHaveURL(/\/transactions$/)
    await expect(page.getByText('Find and filter')).toBeVisible()
    await assertNoHorizontalOverflow(page)
    await captureScreenshot(page, testInfo, 'transactions')

    await activateTab('Monthly')
    await expect(page).toHaveURL(/\/monthly$/)
    await expect(page.locator('.card-hero').first()).toBeVisible()
    await assertNoHorizontalOverflow(page)

    await activateTab('Obligations')
    await expect(page).toHaveURL(/\/obligations$/)
    await assertNoHorizontalOverflow(page)
    await captureScreenshot(page, testInfo, 'obligations')

    await activateTab('Home')
    await expect(page).toHaveURL(/\/$/)

    expect(errors).toEqual([])
  })

  test('Add Transaction Sheet opens and dismisses cleanly, and /guide renders without overflow', async ({ page }, testInfo) => {
    const errors = attachErrorCollector(page)
    const dark = isDarkProject(testInfo)

    await installOfflineRoutes(page)
    await seedSessionAndTheme(page, { theme: dark ? 'dark' : 'light', authenticated: true })

    await page.goto('/transactions')
    await expect(page.getByText('Find and filter')).toBeVisible()

    const fab = page.getByRole('button', { name: 'Add transaction' })
    await fab.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const dialogBox = await dialog.boundingBox()
    const viewport = page.viewportSize()
    expect(dialogBox).not.toBeNull()
    expect(dialogBox.x).toBeGreaterThanOrEqual(-1)
    expect(dialogBox.x + dialogBox.width).toBeLessThanOrEqual(viewport.width + 1)
    await captureScreenshot(page, testInfo, 'add-sheet')

    await dialog.getByRole('button', { name: 'Close' }).click()
    await expect(dialog).toBeHidden()

    await page.goto('/guide')
    await expect(page.getByText('Kosha Guide')).toBeVisible()
    await assertNoHorizontalOverflow(page)
    await captureScreenshot(page, testInfo, 'guide')

    expect(errors).toEqual([])
  })
})
