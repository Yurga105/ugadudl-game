import { expect, test, type Browser, type Page } from '@playwright/test';

async function createRoom(browser: Browser, nickname: string): Promise<{ page: Page; code: string }> {
  const page = await browser.newPage();
  await page.goto('/');
  await page.getByLabel('Никнейм').fill(nickname);
  await page.getByRole('button', { name: 'Создать комнату' }).click();
  const code = await page.getByTestId('room-code').innerText();
  return { page, code };
}

async function joinRoom(browser: Browser, nickname: string, code: string): Promise<Page> {
  const page = await browser.newPage();
  await page.goto('/');
  await page.getByLabel('Никнейм').fill(nickname);
  await page.getByLabel('Код комнаты').fill(code);
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByText('Комната собирается')).toBeVisible();
  return page;
}

async function drawLine(page: Page): Promise<void> {
  const canvas = page.getByTestId('drawing-canvas');
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Холст не найден');
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.25);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * 0.55, { steps: 12 });
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.35, { steps: 8 });
  await page.mouse.up();
}

async function canvasHasInk(page: Page): Promise<boolean> {
  return page.getByTestId('drawing-canvas').evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext('2d');
    if (!context) return false;
    const { width, height } = element as HTMLCanvasElement;
    const data = context.getImageData(0, 0, width, height).data;
    for (let index = 0; index < data.length; index += 4) {
      const isCanvasBackground = data[index] === 255 && data[index + 1] === 254 && data[index + 2] === 248;
      if (!isCanvasBackground && data[index + 3] > 0) return true;
    }
    return false;
  });
}

type DrawerKey = 'host' | 'guest';

async function waitForActiveDrawer(drawerPage: Page, guesserPage: Page): Promise<{ page: Page; key: DrawerKey }> {
  let key: DrawerKey | null = null;
  await expect(async () => {
    if ((await drawerPage.getByTestId('word-option').count()) > 0) key = 'host';
    else if ((await guesserPage.getByTestId('word-option').count()) > 0) key = 'guest';
    expect(key).not.toBeNull();
  }).toPass({ timeout: 8_000 });
  if (!key) throw new Error('Рисующий не определился');
  return { page: key === 'host' ? drawerPage : guesserPage, key };
}

async function canvasCursor(page: Page): Promise<string> {
  return page.getByTestId('drawing-canvas').evaluate((element) => getComputedStyle(element).cursor);
}

test('два игрока проходят три круга через интерфейс, а сессия восстанавливается после reload', async ({ browser }) => {
  const drawerPage = await browser.newPage();
  const guesserPage = await browser.newPage();
  try {
    await drawerPage.goto('/');
    await guesserPage.goto('/');
    const hostName = 'Рита';
    const guestName = 'Гоша';
    await drawerPage.getByLabel('Никнейм').fill(hostName);
    await drawerPage.getByRole('button', { name: 'Создать комнату' }).click();
    const code = await drawerPage.getByTestId('room-code').innerText();

    await drawerPage.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await drawerPage.getByTestId('copy-code').click();
    await expect(drawerPage.getByRole('button', { name: 'Код скопирован' })).toBeVisible();
    const copiedValue = await drawerPage.evaluate(() => navigator.clipboard.readText());
    expect(copiedValue).toBe(code);
    expect(copiedValue).not.toContain('http');
    expect(copiedValue).toHaveLength(6);

    await guesserPage.getByLabel('Никнейм').fill(guestName);
    await guesserPage.getByLabel('Код комнаты').fill(code);
    await guesserPage.getByRole('button', { name: 'Войти' }).click();
    await expect(guesserPage.getByText('Комната собирается')).toBeVisible();

    await drawerPage.getByRole('button', { name: 'Начать игру' }).click();
    const names: Record<DrawerKey, string> = { host: hostName, guest: guestName };
    const pages: Record<DrawerKey, Page> = { host: drawerPage, guest: guesserPage };
    const roundsDrawn: Record<DrawerKey, number> = { host: 0, guest: 0 };

    for (let round = 1; round <= 6; round += 1) {
      const activeDrawer = await waitForActiveDrawer(drawerPage, guesserPage);
      const activeGuesserKey: DrawerKey = activeDrawer.key === 'host' ? 'guest' : 'host';
      const activeGuesserName = names[activeGuesserKey];
      roundsDrawn[activeDrawer.key] += 1;

      await expect(pages[activeDrawer.key].locator('.round-chip')).toHaveText(`Раунд ${round} / 6`);
      await pages[activeDrawer.key].getByTestId('word-option').first().click();
      const secretLocator = pages[activeDrawer.key].getByTestId('secret-word');
      await expect(secretLocator).toBeVisible();
      const secretWord = (await secretLocator.innerText()).split('\n').at(-1)?.trim();
      if (!secretWord) throw new Error('Секретное слово не отображается');
      await expect(pages[activeGuesserKey].getByTestId('secret-word')).toHaveCount(0);

      if (round === 1) {
        await expect.poll(() => canvasCursor(pages[activeDrawer.key]), { timeout: 5_000 }).toContain('url(');
        await expect.poll(() => canvasCursor(pages[activeGuesserKey])).not.toContain('url(');

        await pages[activeDrawer.key].getByRole('button', { name: 'Ластик' }).click();
        await expect(pages[activeDrawer.key].getByTestId('drawing-canvas')).toHaveClass(/tool-eraser/);
        await expect.poll(() => canvasCursor(pages[activeDrawer.key])).toContain('url(');
        await pages[activeDrawer.key].getByRole('button', { name: 'Кисть' }).click();
        await expect(pages[activeDrawer.key].getByTestId('drawing-canvas')).toHaveClass(/tool-brush/);

        await drawLine(pages[activeDrawer.key]);
        await expect.poll(() => canvasHasInk(pages[activeGuesserKey]), { timeout: 6_000 }).toBe(true);

        const guessInput = pages[activeGuesserKey].getByLabel('Ваше предположение');
        await expect(guessInput).toBeEnabled();
        await guessInput.fill('намеренно неправильный ответ');
        await pages[activeGuesserKey].getByRole('button', { name: 'Отправить предположение' }).click();
        await expect(pages[activeGuesserKey].getByText('намеренно неправильный ответ').first()).toBeVisible();
      }

      await pages[activeGuesserKey].waitForTimeout(700);
      const guessInput = pages[activeGuesserKey].getByLabel('Ваше предположение');
      await expect(guessInput).toBeEnabled();
      await guessInput.fill(secretWord);
      await guessInput.press('Enter');
      await expect(pages[activeGuesserKey].getByText('Верно! Вы угадали слово')).toBeVisible();
      await expect(pages[activeGuesserKey].getByText(`Игрок ${activeGuesserName} угадал слово`).first()).toBeVisible();
    }

    expect(roundsDrawn).toEqual({ host: 3, guest: 3 });
    await expect(drawerPage.getByText('Матч завершён').first()).toBeVisible({ timeout: 25_000 });
    await expect(drawerPage.getByTestId('winner-names')).toContainText(hostName);
    await expect(drawerPage.getByTestId('winner-names')).toContainText(guestName);

    await drawerPage.getByRole('button', { name: 'Сыграть ещё раз' }).click();
    await expect(drawerPage.locator('.round-chip')).toHaveText('Раунд 1 / 6');
    await expect(drawerPage.getByText(/Игрок выбирает слово|Ваш ход/).first()).toBeVisible();
    await drawerPage.reload();
    await expect(drawerPage.getByText(/Игрок выбирает слово|Ваш ход/).first()).toBeVisible({ timeout: 10_000 });
  } finally {
    await drawerPage.close();
    await guesserPage.close();
  }
});


test('длинная история чата не выталкивает поле предположения из экрана', async ({ browser }) => {
  const drawerPage = await browser.newPage();
  const guesserPage = await browser.newPage();
  try {
    await drawerPage.goto('/');
    await guesserPage.goto('/');
    await drawerPage.getByLabel('Никнейм').fill('Рита');
    await drawerPage.getByRole('button', { name: 'Создать комнату' }).click();
    const code = await drawerPage.getByTestId('room-code').innerText();

    await guesserPage.getByLabel('Никнейм').fill('Гоша');
    await guesserPage.getByLabel('Код комнаты').fill(code);
    await guesserPage.getByRole('button', { name: 'Войти' }).click();
    await expect(guesserPage.getByText('Комната собирается')).toBeVisible();
    await drawerPage.getByRole('button', { name: 'Начать игру' }).click();

    const activeDrawer = await waitForActiveDrawer(drawerPage, guesserPage);
    const activeGuesserPage = activeDrawer.page === drawerPage ? guesserPage : drawerPage;
    await activeDrawer.page.getByTestId('word-option').first().click();

    const guessInput = activeGuesserPage.getByLabel('Ваше предположение');
    const desktopForm = activeGuesserPage.locator('.desktop-chat .chat-form');
    const desktopMessages = activeGuesserPage.locator('.desktop-chat .chat-messages');

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const message = `проверка переполнения чата ${attempt + 1}`;
      await expect(guessInput).toBeEnabled();
      await guessInput.fill(message);
      await guessInput.press('Enter');
      await expect(activeGuesserPage.getByText(message).first()).toBeVisible();
      await activeGuesserPage.waitForTimeout(650);
    }

    await expect.poll(async () => desktopMessages.evaluate((element) => element.scrollHeight > element.clientHeight + 1))
      .toBe(true);
    await expect(desktopMessages).toHaveCSS('overflow-y', /auto|scroll/);
    await expect(desktopForm).toBeInViewport();
    await expect(guessInput).toBeEnabled();

    await expect(guessInput).toBeEnabled();
    await guessInput.fill('ещё одна неверная попытка после переполнения');
    await guessInput.press('Enter');
    await expect(activeGuesserPage.getByText('ещё одна неверная попытка после переполнения').first()).toBeVisible();

    await activeGuesserPage.waitForTimeout(650);
    const secretLocator = activeDrawer.page.getByTestId('secret-word');
    const secretWord = (await secretLocator.innerText()).split('\n').at(-1)?.trim();
    if (!secretWord) throw new Error('Секретное слово не отображается');
    await expect(guessInput).toBeEnabled();
    await guessInput.fill(secretWord);
    await guessInput.press('Enter');
    await expect(activeGuesserPage.getByText('Верно! Вы угадали слово')).toBeVisible();

    const nextDrawer = await waitForActiveDrawer(drawerPage, guesserPage);
    const nextGuesserPage = nextDrawer.page === drawerPage ? guesserPage : drawerPage;
    const nextInput = nextGuesserPage.getByLabel('Ваше предположение');
    const nextForm = nextGuesserPage.locator('.desktop-chat .chat-form');

    expect(await desktopMessages.evaluate((element) => element.scrollHeight)).toBeGreaterThan(0);
    await nextDrawer.page.getByTestId('word-option').first().click();
    await expect(nextInput).toBeVisible();
    await expect(nextInput).toBeEnabled();
    await expect(nextForm).toBeInViewport();
  } finally {
    await drawerPage.close();
    await guesserPage.close();
  }
});


test('мобильный интерфейс показывает холст и панели без горизонтального переполнения', async ({ browser }) => {
  const mobile = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const desktop = await browser.newPage();
  try {
    await mobile.goto('/');
    await mobile.getByLabel('Никнейм').fill('Мобилка');
    await mobile.getByRole('button', { name: 'Создать комнату' }).click();
    const code = await mobile.getByTestId('room-code').innerText();

    await desktop.goto('/');
    await desktop.getByLabel('Никнейм').fill('Настольщик');
    await desktop.getByLabel('Код комнаты').fill(code);
    await desktop.getByRole('button', { name: 'Войти' }).click();
    await expect(desktop.getByText('Комната собирается')).toBeVisible();
    await mobile.getByRole('button', { name: 'Начать игру' }).click();

    await expect(mobile.getByTestId('drawing-canvas')).toBeVisible();
    await expect(mobile.getByRole('tab', { name: 'Игроки' })).toBeVisible();
    await expect(mobile.getByRole('tab', { name: 'Чат' })).toBeVisible();
    await mobile.getByRole('tab', { name: 'Чат' }).tap();
    await expect(mobile.getByLabel('Ваше предположение')).toBeAttached();

    const metrics = await mobile.evaluate(() => ({
      innerWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      canvasOverflow: (() => {
        const canvas = document.querySelector('[data-testid="drawing-canvas"]');
        if (!canvas) return true;
        const rect = canvas.getBoundingClientRect();
        return rect.left < -1 || rect.right > window.innerWidth + 1;
      })(),
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth + 1);
    expect(metrics.canvasOverflow).toBe(false);
  } finally {
    await mobile.close();
    await desktop.close();
  }
});
