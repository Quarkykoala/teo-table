import { expect, test, type Page } from '@playwright/test';

const INVITE_CODE = 'TESTCODE12';
const JOIN_PATH = `/join/${INVITE_CODE}`;

interface ReplaceStateCall {
  url: string | URL | null | undefined;
}

async function setupJoinMocks(page: Page, options?: { verifyUser?: { signedIn: true; displayName: string; invitesLeft: number } }) {
  await page.route(`**/api/invites/${INVITE_CODE}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ valid: true, inviterName: 'Bob' }),
    });
  });

  await page.route('**/api/auth/signin/options', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ceremonyId: 'test-ceremony-1',
        options: {
          challenge: 'dGVzdC1jaGFsbGVuZ2U',
          rpId: '127.0.0.1',
          allowCredentials: [],
          userVerification: 'preferred',
        },
      }),
    });
  });

  if (options?.verifyUser) {
    await page.route('**/api/auth/signin/verify', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(options.verifyUser),
      });
    });
  }
}

async function spyReplaceState(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as { __replaceStateCalls: ReplaceStateCall[] };
    win.__replaceStateCalls = [];
    const original = window.history.replaceState.bind(window.history);
    window.history.replaceState = function (data, unused, url) {
      win.__replaceStateCalls.push({ url });
      return original(data, unused, url);
    };
  });
}

async function getReplaceStateCalls(page: Page): Promise<ReplaceStateCall[]> {
  return page.evaluate(() => {
    const win = window as unknown as { __replaceStateCalls?: ReplaceStateCall[] };
    return win.__replaceStateCalls ?? [];
  });
}

test.describe('Header sign-in on /join/:code', () => {
  test('keeps /join/:code and browser history intact when passkey sign-in is cancelled (AbortError)', async ({ page }) => {
    await setupJoinMocks(page);

    await page.goto('/#/');
    await page.goto(JOIN_PATH);
    await expect(page.getByRole('heading', { name: /Bob saved you/i })).toBeVisible();

    await spyReplaceState(page);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
          get: async () => {
            throw new DOMException('User cancelled passkey prompt', 'AbortError');
          },
        },
      });
    });

    await page.locator('header button.wall-signin').click();

    await expect(page.locator('header button.wall-signin')).toBeEnabled();
    await expect(page.locator('header button.wall-signin')).toHaveText('Sign in');
    expect(new URL(page.url()).pathname).toBe(JOIN_PATH);
    expect(await getReplaceStateCalls(page)).toEqual([]);
    await expect(page.locator('.form-error[role="alert"]')).toHaveCount(0);
    await expect(page.locator('#join-name-input')).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/#\/$/);
  });

  test('shows inline sign-in alert on /join/:code when passkey fails (NotSupportedError) and clears on form edit', async ({ page }) => {
    await setupJoinMocks(page);

    await page.goto('/#/');
    await page.goto(JOIN_PATH);
    await expect(page.getByRole('heading', { name: /Bob saved you/i })).toBeVisible();

    await spyReplaceState(page);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
          get: async () => {
            throw new DOMException('Passkeys not supported', 'NotSupportedError');
          },
        },
      });
    });

    await page.locator('header button.wall-signin').click();

    const alert = page.locator('.form-error[role="alert"]');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('Your device could not use a passkey.');
    expect(new URL(page.url()).pathname).toBe(JOIN_PATH);
    expect(await getReplaceStateCalls(page)).toEqual([]);

    // Editing the join form clears the stale sign-in error
    await page.locator('#join-name-input').fill('Alice');
    await expect(alert).toHaveCount(0);

    await page.goBack();
    await expect(page).toHaveURL(/\/#\/$/);
  });

  test('keeps /join/:code and renders signed-in notice on successful header sign-in', async ({ page }) => {
    await setupJoinMocks(page, {
      verifyUser: { signedIn: true, displayName: 'Alice', invitesLeft: 3 },
    });

    await page.goto('/#/');
    await page.goto(JOIN_PATH);
    await expect(page.getByRole('heading', { name: /Bob saved you/i })).toBeVisible();

    await spyReplaceState(page);
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
          get: async () => ({
            id: 'mock-cred-id',
            rawId: new Uint8Array([1, 2, 3, 4]).buffer,
            type: 'public-key',
            authenticatorAttachment: 'platform',
            response: {
              clientDataJSON: new Uint8Array([123, 125]).buffer,
              authenticatorData: new Uint8Array(37).buffer,
              signature: new Uint8Array([5, 6, 7, 8]).buffer,
              userHandle: new Uint8Array([9, 10]).buffer,
            },
            getClientExtensionResults: () => ({}),
          }),
        },
      });
    });

    await page.locator('header button.wall-signin').click();

    await expect(page.getByText(/You are already a member, Alice\./i)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to the wall' })).toHaveAttribute('href', '/#/');
    expect(new URL(page.url()).pathname).toBe(JOIN_PATH);
    expect(await getReplaceStateCalls(page)).toEqual([]);

    await page.goBack();
    await expect(page).toHaveURL(/\/#\/$/);
  });
});
