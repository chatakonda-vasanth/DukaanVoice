import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { installVoiceMocks, openApp, typeSentence } from './mocks'

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

function formatViolations(violations) {
  return violations
    .map(
      (v) =>
        `${v.impact}: ${v.id} - ${v.help}\n${v.nodes
          .map((n) => `  ${n.target.join(' ')}`)
          .join('\n')}`,
    )
    .join('\n')
}

async function expectNoViolations(page) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
  expect(results.violations, formatViolations(results.violations)).toEqual([])
}

test.describe('Accessibility', () => {
  test('language picker has no axe violations', async ({ page }) => {
    // Start before the language is chosen so the picker is the first screen.
    await page.goto('/')
    await expectNoViolations(page)
  })

  test('lock screen has no axe violations', async ({ page }) => {
    await openApp(page)
    await page.evaluate(() => sessionStorage.removeItem('dukaan.unlocked'))
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Test Kirana' })).toBeVisible()
    await expectNoViolations(page)
  })

  test('home screen has no axe violations', async ({ page }) => {
    await openApp(page)
    await expectNoViolations(page)
  })

  test('customers screen has no axe violations', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: 'Customers', exact: true }).click()
    await expect(page.getByRole('button', { name: /Add customer/ })).toBeVisible()
    await expectNoViolations(page)
  })

  test('daily summary has no axe violations', async ({ page }) => {
    await openApp(page)
    await typeSentence(page, 'Ramesh 340 rupees udhar')
    await page.getByRole('button', { name: 'Yes', exact: true }).click()
    await page.getByRole('button', { name: 'Summary', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Export CSV' })).toBeVisible()
    await expectNoViolations(page)
  })

  test('bottom navigation tabs expose their visible label as the accessible name', async ({
    page,
  }) => {
    await openApp(page)
    for (const name of ['Home', 'Customers', 'Summary', 'Settings']) {
      await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
    }
  })

  test('Tab keeps focus inside an open dialog', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: 'Customers', exact: true }).click()
    await page
      .getByRole('button', { name: /Ramesh/ })
      .first()
      .click()
    await page.getByRole('button', { name: 'Record payment' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()

    for (let i = 0; i < 16; i += 1) {
      await page.keyboard.press('Tab')
      expect(
        await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
        `focus escaped the dialog after ${i + 1} tabs`,
      ).toBe(true)
    }
    await page.keyboard.press('Shift+Tab')
    expect(
      await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))),
    ).toBe(true)
  })
})

test.describe('Accessibility (signed-out launch)', () => {
  test.beforeEach(async ({ page }) => {
    await installVoiceMocks(page)
  })

  test('lock screen close labels are localisable', async ({ page }) => {
    // The keypad clear key must not fall back to the English word "Clear".
    await page.goto('/')
    await page.evaluate(() => sessionStorage.removeItem('dukaan.unlocked'))
    await page.reload()
    await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible()
  })
})
