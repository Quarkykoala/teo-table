import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** The overlap page has a Speak button and needs no account. */
const PAGE = '/overlap/AAAAAAAAAAAAAAAAAAAAAA';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';

interface FakeMic {
  /** What the browser says about permission, before and after it has asked. */
  state: string;
  after?: string;
  answer: 'allow' | 'refuse' | 'busy' | 'never';
}

async function openWith(page: Page, mic: FakeMic | 'missing'): Promise<void> {
  await page.addInitScript((fake) => {
    if (fake === 'missing') {
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
      return;
    }
    const win = window as unknown as { asked: number; stopped: number; allow: () => void };
    win.asked = 0;
    win.stopped = 0;
    navigator.permissions.query = async () =>
      ({ state: win.asked > 0 ? (fake.after ?? fake.state) : fake.state }) as PermissionStatus;
    const stream = (): MediaStream => {
      const { stream: made } = new AudioContext().createMediaStreamDestination();
      const [track] = made.getTracks();
      const stop = track.stop.bind(track);
      track.stop = () => {
        win.stopped += 1;
        stop();
      };
      return made;
    };
    navigator.mediaDevices.getUserMedia = async () => {
      win.asked += 1;
      if (fake.answer === 'refuse') throw new DOMException('no', 'NotAllowedError');
      if (fake.answer === 'busy') throw new DOMException('busy', 'NotReadableError');
      if (fake.answer === 'never') await new Promise<void>((resolve) => { win.allow = resolve; });
      return stream();
    };
  }, mic);
  await page.route('**/api/overlap/*', (route) => route.fulfill({ json: { name: 'Maya', own: false, hasMap: false } }));
  await page.goto(PAGE);
  await page.getByRole('button', { name: 'Speak instead of typing' }).click();
}

const asked = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { asked: number }).asked);
const recording = (page: Page) => page.getByRole('button', { name: 'Stop dictating' });

test.describe('Microphone pop-up on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('asks first, then records once allowed', async ({ page }) => {
    await openWith(page, { state: 'prompt', answer: 'allow' });
    const popup = page.getByRole('dialog');
    await expect(popup).toContainText('Choose Allow');
    expect(await asked(page)).toBe(0);
    expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([]);
    await popup.getByRole('button', { name: 'Allow microphone' }).click();
    await expect(recording(page)).toBeVisible();
    await expect(popup).toHaveCount(0);
  });

  test('goes straight to recording when already allowed', async ({ page }) => {
    await openWith(page, { state: 'granted', answer: 'allow' });
    await expect(recording(page)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('shows how to unblock a blocked microphone, and Try again asks again', async ({ page }) => {
    await openWith(page, { state: 'denied', answer: 'refuse' });
    const popup = page.getByRole('dialog');
    await expect(popup).toContainText('Your microphone is blocked');
    await expect(popup.getByRole('listitem')).toHaveCount(3);
    await popup.getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => asked(page)).toBe(1);
    await expect(popup).toContainText('Your microphone is blocked');
    await popup.getByRole('button', { name: 'I’ll type' }).click();
    await expect(popup).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Speak instead of typing' })).toBeFocused();
  });

  test('a closed question can be asked again, but a silent refusal gets the steps', async ({ page }) => {
    await openWith(page, { state: 'prompt', answer: 'refuse' });
    const popup = page.getByRole('dialog');
    await popup.getByRole('button', { name: 'Allow microphone' }).click();
    await expect(popup).toContainText('The question closed');
    await popup.getByRole('button', { name: 'Allow microphone' }).click();
    await expect(popup).toContainText('Your microphone is blocked');
  });

  test('choosing to type while the browser is asking never leaves the microphone on', async ({ page }) => {
    await openWith(page, { state: 'prompt', answer: 'never' });
    const popup = page.getByRole('dialog');
    await popup.getByRole('button', { name: 'Allow microphone' }).click();
    await expect(popup).toContainText('Your browser is asking now');
    await popup.getByRole('button', { name: 'I’ll type' }).click();
    await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
    await expect.poll(() => page.evaluate(() => (window as unknown as { stopped: number }).stopped)).toBe(1);
    await expect(recording(page)).toHaveCount(0);
  });

  test('says so when a call is using the microphone', async ({ page }) => {
    await openWith(page, { state: 'granted', answer: 'busy' });
    await expect(page.getByRole('alert')).toContainText('maybe a call');
  });
});

test.describe('Microphone pop-up inside another app', () => {
  test.use({ viewport: { width: 375, height: 667 }, userAgent: `${IPHONE} Mobile/15E148 Instagram 360.0` });

  test('sends people to Safari when there is no microphone', async ({ page }) => {
    await openWith(page, 'missing');
    const popup = page.getByRole('dialog');
    await expect(popup).toContainText('Open this page in Safari');
    await expect(popup.getByRole('button', { name: 'Copy link' })).toBeVisible();
  });
});
