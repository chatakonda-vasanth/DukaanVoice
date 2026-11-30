import { expect, test } from '@playwright/test'
import { openApp, typeSentence } from './mocks'

const readLayout = (page) =>
  page.evaluate(() => {
    const viewport = document.documentElement.clientWidth
    const overflowing = []
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect()
      if (rect.right > viewport + 1) {
        overflowing.push(`${el.tagName}.${String(el.className).slice(0, 50)}`)
      }
    }
    const smallTargets = []
    for (const el of document.querySelectorAll('button, a[href], input, textarea, select')) {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') continue
      if (rect.width === 0 || rect.height === 0) continue
      if (rect.width < 44 || rect.height < 44) {
        smallTargets.push(
          `${el.tagName} ${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30)} ${Math.round(rect.width)}x${Math.round(rect.height)}`,
        )
      }
    }
    return {
      viewport,
      scrollWidth: document.documentElement.scrollWidth,
      overflowing,
      smallTargets,
    }
  })

async function expectFits(page, screen) {
  const layout = await readLayout(page)
  expect(layout.scrollWidth, `${screen}: page scrolls sideways`).toBeLessThanOrEqual(
    layout.viewport,
  )
  expect(layout.overflowing, `${screen}: elements past the right edge`).toEqual([])
  expect(layout.smallTargets, `${screen}: touch targets under 44px`).toEqual([])
}

for (const width of [320, 360, 412]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('all four tabs fit without sideways scrolling or tiny targets', async ({ page }) => {
      await openApp(page)

      await page.evaluate(() => sessionStorage.removeItem('dukaan.unlocked'))
      await page.reload()
      await expect(page.getByRole('heading', { name: 'Test Kirana' })).toBeVisible()
      await expectFits(page, 'lock')

      await openApp(page)
      await expect(page.getByRole('button', { name: 'Tap the mic and speak' })).toBeVisible()
      await expectFits(page, 'home')

      await page.getByRole('button', { name: 'Customers', exact: true }).click()
      await expect(page.getByRole('button', { name: /Add customer/ })).toBeVisible()
      await expectFits(page, 'customers')

      await page.getByRole('button', { name: 'Home', exact: true }).click()
      await typeSentence(page, 'Ramesh 340 rupees udhar')
      await page.getByRole('button', { name: 'Yes', exact: true }).click()
      await page.getByRole('button', { name: 'Summary', exact: true }).click()
      await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
      await expectFits(page, 'summary')
    })
  })
}
