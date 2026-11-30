import { expect, test } from '@playwright/test'

/** Press four digits on the big keypad. */
async function enterPin(page, pin) {
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click()
  }
}

/** Walk the whole first-launch flow: splash → language → consent → shop → PIN → recovery. */
async function createShop(page, { name = 'Sharma Kirana', owner = 'Ramesh', pin = '1234' } = {}) {
  await page.goto('/')
  // Splash advances by itself; the picker follows.
  await page.getByRole('button', { name: /English/ }).click({ timeout: 15_000 })
  await page.getByRole('button', { name: 'I understand, continue' }).click()
  await page.getByLabel('Shop name').fill(name)
  await page.getByLabel('Your name').fill(owner)
  await page.getByRole('button', { name: 'Kirana', exact: true }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()

  await enterPin(page, pin)
  await enterPin(page, pin)

  await expect(page.getByText('Your recovery code')).toBeVisible()
  const code = (await page.locator('[data-recovery-group]').allInnerTexts()).join('')
  await page.getByLabel('I have saved this code').check()
  await page.getByRole('button', { name: 'Finish setup' }).click()

  // First visit: the three-step tour, then the home screen.
  await expect(page.getByRole('heading', { name: 'How to use Dukaan Voice' })).toBeVisible()
  await page.getByRole('button', { name: 'Skip tour' }).click()
  await expect(page.getByRole('button', { name: 'Tap the mic and speak' })).toBeVisible()
  return code
}

test.describe('Onboarding and lock', () => {
  test('creates a shop and PIN, reloads locked, unlocks, and keeps the ledger', async ({
    page,
  }) => {
    await createShop(page)

    // One sale through the typed fallback (voice is mocked elsewhere).
    await page.getByRole('button', { name: 'Type instead' }).click()
    await page.locator('#typed-sale').fill('Ramesh 340 rupees udhar')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Yes', exact: true }).click()
    // The amount appears twice on purpose: in today's total and in the entry.
    await expect(page.getByText('₹340').first()).toBeVisible()

    // A reload is a new launch: the shop name and PIN pad appear.
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Sharma Kirana' })).toBeVisible()
    await expect(page.getByText('Welcome back')).toBeVisible()

    await enterPin(page, '1234')
    await expect(page.getByRole('button', { name: 'Tap the mic and speak' })).toBeVisible()
    await expect(page.getByText('₹340').first()).toBeVisible()
  })

  test('a wrong PIN is refused, then the recovery code resets the PIN', async ({ page }) => {
    const recoveryCode = await createShop(page)
    await page.reload()

    await enterPin(page, '9999')
    await expect(page.getByText('Wrong PIN. Try again.')).toBeVisible()

    await page.getByRole('button', { name: 'Forgot PIN?' }).click()
    await page.locator('#recovery-code').fill(recoveryCode)
    await page.getByRole('button', { name: 'Continue', exact: true }).click()

    await expect(page.getByRole('heading', { name: 'Set a new PIN' })).toBeVisible()
    await enterPin(page, '2468')
    await enterPin(page, '2468')
    await expect(page.getByRole('button', { name: 'Tap the mic and speak' })).toBeVisible()
  })
})
