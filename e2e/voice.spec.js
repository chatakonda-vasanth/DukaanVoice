import { expect, test } from '@playwright/test'
import { answer, openApp, speak, typeSentence } from './mocks'

test.describe('Dukaan Voice flows', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('sale via voice is saved after a spoken confirmation', async ({ page }) => {
    await speak(page, 'Ramesh 340 rupees udhar')
    await expect(page.getByText('Ramesh', { exact: false })).toBeVisible()
    await expect(page.getByText('₹340')).toBeVisible()
    await answer(page, 'Yes')
    await expect(page.getByText("Saved. Ramesh's total due is 1240 rupees.")).toBeVisible()
  })

  test('double-tapping Yes saves only one entry', async ({ page }) => {
    await typeSentence(page, 'Ramesh 340 rupees udhar')
    await expect(page.getByRole('button', { name: 'Yes', exact: true })).toBeVisible()

    // Two taps in the same tick: the second must not write a second sale.
    await page.evaluate(() => {
      const yes = [...document.querySelectorAll('button')].find(
        (button) => button.textContent.trim() === 'Yes',
      )
      yes.click()
      yes.click()
    })

    await expect(page.getByText("Saved. Ramesh's total due is 1240 rupees.")).toBeVisible()
    const count = await page.evaluate(
      () =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open('dukaan-voice')
          request.onerror = () => reject(request.error)
          request.onsuccess = () => {
            const db = request.result
            const total = db
              .transaction('transactions', 'readonly')
              .objectStore('transactions')
              .count()
            total.onsuccess = () => resolve(total.result)
            total.onerror = () => reject(total.error)
          }
        }),
    )
    expect(count).toBe(1)
  })

  test('payment records a repayment and lowers the due', async ({ page }) => {
    await typeSentence(page, 'Ramesh ne 200 diye')
    await expect(page.getByText('Ramesh paid 200 rupees. Correct?')).toBeVisible()
    await answer(page, 'Yes')
    await expect(
      page.getByText('Saved. Ramesh paid 200 rupees. 700 rupees still due.'),
    ).toBeVisible()
  })

  test('balance question is answered without saving', async ({ page }) => {
    await typeSentence(page, 'Ramesh balance')
    await expect(page.getByText('Ramesh owes 900 rupees.')).toBeVisible()
  })

  test('delete last entry and undo restores it', async ({ page }) => {
    await typeSentence(page, 'Ramesh 340 rupees udhar')
    await answer(page, 'Yes')
    await expect(page.getByText("Saved. Ramesh's total due is 1240 rupees.")).toBeVisible()

    await typeSentence(page, 'delete last entry')
    await expect(page.getByText('Delete the last entry? Say haan.')).toBeVisible()
    // A delete is only confirmed by voice: there is no Yes button for it.
    await expect(page.getByRole('button', { name: 'Yes', exact: true })).toHaveCount(0)
    await speak(page, 'haan')
    await expect(page.getByText('Last entry deleted.')).toBeVisible()

    const undo = page.getByRole('button', { name: 'Undo', exact: true })
    await expect(undo).toBeVisible()
    await undo.click()
    await expect(page.getByText('Entry is back.')).toBeVisible()
  })

  test('saying no twice opens the editable card', async ({ page }) => {
    await typeSentence(page, 'Ramesh 340 rupees udhar')
    await answer(page, 'No')
    await answer(page, 'No')
    await expect(page.getByText('Fix this entry')).toBeVisible()
    await page.locator('#edit-amount').fill('360')
    await page.getByRole('button', { name: 'Save entry' }).click()
    await expect(page.getByText("Saved. Ramesh's total due is 1260 rupees.")).toBeVisible()
  })

  test('offline banner shows and typing still works', async ({ page }) => {
    await page.context().setOffline(true)
    await expect(page.getByText('📴 Offline')).toBeVisible()
    await expect(
      page.getByText('Everything saves on this phone. No internet needed.'),
    ).toBeVisible()

    // Voice is unavailable offline, so the typed fallback is offered.
    await expect(page.locator('#typed-sale')).toBeVisible()
    await typeSentence(page, 'Ramesh 100 rupees udhar')
    await answer(page, 'Yes')
    await expect(page.getByText("Saved. Ramesh's total due is 1000 rupees.")).toBeVisible()
  })
})
