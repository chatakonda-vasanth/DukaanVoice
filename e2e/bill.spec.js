import { expect, test } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { openApp, speak } from './mocks'

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

const billPanel = (page) => page.locator('section[aria-label="Bill"]')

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

/** Every element must stay inside the viewport, with no sideways scroll. */
async function expectFits(page, screen) {
  const layout = await page.evaluate(() => {
    const viewport = document.documentElement.clientWidth
    const overflowing = []
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect()
      if (rect.right > viewport + 1) {
        overflowing.push(`${el.tagName}.${String(el.className).slice(0, 50)}`)
      }
    }
    return { viewport, scrollWidth: document.documentElement.scrollWidth, overflowing }
  })
  expect(layout.scrollWidth, `${screen}: page scrolls sideways`).toBeLessThanOrEqual(
    layout.viewport,
  )
  expect(layout.overflowing, `${screen}: elements past the right edge`).toEqual([])
}

/** Read the ledger straight from IndexedDB, the way a reload would. */
function readLedger(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('dukaan-voice')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const database = request.result
          const tx = database.transaction(['transactions', 'customers', 'bills'], 'readonly')
          const read = (store) =>
            new Promise((done, fail) => {
              const query = tx.objectStore(store).getAll()
              query.onsuccess = () => done(query.result)
              query.onerror = () => fail(query.error)
            })
          Promise.all([read('transactions'), read('customers'), read('bills')])
            .then(([transactions, customers, bills]) => resolve({ transactions, customers, bills }))
            .catch(reject)
        }
      }),
  )
}

async function unlockIfNeeded(page) {
  const mic = page.getByRole('button', { name: 'Tap the mic and speak' })
  if (await mic.isVisible().catch(() => false)) return
  for (const digit of '1234') {
    await page.getByRole('button', { name: digit, exact: true }).click()
  }
  await expect(mic).toBeVisible()
}

/** The spoken sequence from the brief, up to the discounted total. */
async function buildBill(page) {
  // Waiting for each turn's status keeps the next mic tap from landing while
  // the previous phrase is still being recognised (the mock consumes one
  // queued phrase per recognition).
  await speak(page, 'Ramesh ka bill')
  await expect(page.getByText("Ramesh's bill. Say the items.")).toBeVisible()
  await expect(billPanel(page)).toBeVisible()

  await speak(page, 'sugar 1 kg 40 rupees')
  await expect(page.getByText('sugar 1 kg — ₹40.')).toBeVisible()
  await expect(billPanel(page)).toContainText('sugar')
  await expect(billPanel(page)).toContainText('₹40')

  // A repeat item prices itself from the saved default.
  await speak(page, '2 kilos sugar')
  await expect(page.getByText('sugar 2 kg — ₹80.')).toBeVisible()
  await expect(billPanel(page)).toContainText('₹80')

  await speak(page, 'oil 1 litre 120')
  await expect(page.getByText('oil 1 litre — ₹120.')).toBeVisible()
  await expect(billPanel(page)).toContainText('oil')
  await expect(billPanel(page)).toContainText('₹120')

  await speak(page, '10 rupees discount')
  await expect(page.getByText('Discount ₹10. Total ₹190.')).toBeVisible()
  await expect(billPanel(page)).toContainText('-₹10')
  await expect(billPanel(page)).toContainText('₹190')
}

for (const width of [320, 360, 412]) {
  test.describe(`${width}px wide`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('the live bill fits, builds by voice and passes axe', async ({ page }) => {
      await openApp(page)
      await buildBill(page)
      await expectFits(page, 'live bill')

      const results = await new AxeBuilder({ page }).withTags(TAGS).analyze()
      expect(results.violations, formatViolations(results.violations)).toEqual([])
    })
  })
}

test.describe('bill confirmation', () => {
  test.use({ viewport: { width: 360, height: 800 } })

  test('saves one entry whose amount matches the balance, then shares it', async ({ page }) => {
    await openApp(page)
    await buildBill(page)

    // "bill done udhar" is answered with a spoken "haan"; the second phrase
    // waits so the read-back is spoken before the confirmation is accepted.
    await page.evaluate(() => {
      window.__speakNext('bill done udhar')
      window.__speakNext('haan', 0.95, 800)
    })
    await page.getByRole('button', { name: 'Tap the mic and speak' }).click()
    await expect(page.getByText("Saved. Ramesh's total due is 1090 rupees.")).toBeVisible()
    // The read-back named the final total and the payment type before the
    // spoken haan was accepted.
    const spoken = await page.evaluate(() => window.__spoken)
    expect(spoken).toContain('Ramesh, 190 rupees, Credit. Correct?')

    // The draft is gone: a saved bill is no longer open.
    await expect(billPanel(page)).toHaveCount(0)

    const ledger = await readLedger(page)
    expect(ledger.transactions).toHaveLength(1)
    expect(ledger.transactions[0]).toMatchObject({
      amount: 190,
      subtotal: 200,
      discount: 10,
      type: 'credit',
    })
    expect(ledger.transactions[0].items).toHaveLength(2)
    expect(ledger.transactions[0].items.map((item) => item.name)).toEqual(['sugar', 'oil'])
    expect(ledger.customers.find((row) => row.id === 'c1').balance).toBe(1090)
    expect(ledger.bills).toHaveLength(0)

    // Saved bills open in the same left/right layout, with a wa.me share URL.
    await page.getByRole('button', { name: 'View bill' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog).toContainText('Subtotal')
    await expect(dialog).toContainText('₹200')
    await expect(dialog).toContainText('-₹10')
    await expect(dialog).toContainText('₹190')

    const share = dialog.getByRole('link', { name: 'Share bill' })
    await expect(share).toBeVisible()
    const href = await share.getAttribute('href')
    expect(href).toMatch(/^https:\/\/wa\.me\/919000000001\?text=/)
    // URL-encoded bill text: the rupee sign and the line breaks are escaped.
    expect(href).toContain('%E2%82%B9')
    expect(href).toContain('%0A')
  })

  test('the draft survives a reload without changing a balance', async ({ page }) => {
    await openApp(page)
    await speak(page, 'Ramesh ka bill')
    await expect(billPanel(page)).toBeVisible()
    await speak(page, 'sugar 1 kg 40 rupees')
    await expect(page.getByText('sugar 1 kg — ₹40.')).toBeVisible()
    await expect(billPanel(page)).toContainText('sugar')
    await expect(billPanel(page)).toContainText('₹40')

    const before = await readLedger(page)
    expect(before.bills).toHaveLength(1)
    expect(before.customers.find((row) => row.id === 'c1').balance).toBe(900)
    expect(before.transactions).toHaveLength(0)

    await page.reload()
    await unlockIfNeeded(page)

    await expect(billPanel(page)).toBeVisible()
    await expect(billPanel(page)).toContainText('sugar')
    await expect(billPanel(page)).toContainText('₹40')

    const after = await readLedger(page)
    expect(after.customers.find((row) => row.id === 'c1').balance).toBe(900)
    expect(after.transactions).toHaveLength(0)
  })
})
