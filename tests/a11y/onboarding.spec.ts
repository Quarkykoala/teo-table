import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
] as const;

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba {
  const trimmed = value.trim();
  const rgbMatch =
    /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+))?\s*\)$/.exec(
      trimmed,
    );
  if (rgbMatch) {
    return {
      r: Number(rgbMatch[1]),
      g: Number(rgbMatch[2]),
      b: Number(rgbMatch[3]),
      a: rgbMatch[4] === undefined ? 1 : Number(rgbMatch[4]),
    };
  }
  const srgbMatch =
    /^color\(\s*srgb\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:\s*\/\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?))?\s*\)$/i.exec(
      trimmed,
    );
  if (srgbMatch) {
    const rawAlpha = srgbMatch[4];
    const alpha =
      rawAlpha === undefined
        ? 1
        : rawAlpha.endsWith('%')
          ? Number(rawAlpha.slice(0, -1)) / 100
          : Number(rawAlpha);
    return {
      r: Math.min(1, Math.max(0, Number(srgbMatch[1]))) * 255,
      g: Math.min(1, Math.max(0, Number(srgbMatch[2]))) * 255,
      b: Math.min(1, Math.max(0, Number(srgbMatch[3]))) * 255,
      a: alpha,
    };
  }
  throw new Error(`Unsupported color format: ${value}`);
}

function composite(fg: Rgba, bg: Rgba): Rgba {
  const alpha = fg.a + bg.a * (1 - fg.a);
  if (alpha === 0) {
    return { r: 255, g: 255, b: 255, a: 0 };
  }
  return {
    r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / alpha,
    g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / alpha,
    b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / alpha,
    a: alpha,
  };
}

function relativeLuminance(color: Rgba): number {
  const channel = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrastRatio(foreground: string, background: string): number {
  const bg = parseColor(background);
  const fg = composite(parseColor(foreground), bg);
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

async function getEffectiveColors(
  page: Page,
  selector: string,
  pseudo?: string,
): Promise<{ fg: string; bg: string }> {
  return page.evaluate(
    ({ sel, ps }) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) {
        throw new Error(`Element not found: ${sel}`);
      }
      const style = window.getComputedStyle(el, ps ?? null);
      const fg = style.color;

      const parse = (raw: string): [number, number, number, number] => {
        const trimmed = raw.trim();
        const m =
          /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+))?\s*\)$/.exec(
            trimmed,
          );
        if (m) {
          return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
        }
        const srgb =
          /^color\(\s*srgb\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s+([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(?:\s*\/\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?))?\s*\)$/i.exec(
            trimmed,
          );
        if (srgb) {
          const rawAlpha = srgb[4];
          const alpha =
            rawAlpha === undefined
              ? 1
              : rawAlpha.endsWith('%')
                ? Number(rawAlpha.slice(0, -1)) / 100
                : Number(rawAlpha);
          return [
            Math.min(1, Math.max(0, Number(srgb[1]))) * 255,
            Math.min(1, Math.max(0, Number(srgb[2]))) * 255,
            Math.min(1, Math.max(0, Number(srgb[3]))) * 255,
            alpha,
          ];
        }
        return [255, 255, 255, 1];
      };

      const layers: Array<[number, number, number, number]> = [];
      let current: HTMLElement | null = el;
      while (current) {
        const bgColor = window.getComputedStyle(current).backgroundColor;
        const parsed = parse(bgColor);
        if (parsed[3] > 0) {
          layers.push(parsed);
          if (parsed[3] >= 0.999) break;
        }
        current = current.parentElement;
      }

      let acc: [number, number, number, number] = [255, 255, 255, 1];
      for (let i = layers.length - 1; i >= 0; i -= 1) {
        const [r, g, b, a] = layers[i];
        const outA = a + acc[3] * (1 - a);
        acc = [
          (r * a + acc[0] * acc[3] * (1 - a)) / outA,
          (g * a + acc[1] * acc[3] * (1 - a)) / outA,
          (b * a + acc[2] * acc[3] * (1 - a)) / outA,
          outA,
        ];
      }

      return {
        fg,
        bg: `rgb(${Math.round(acc[0])}, ${Math.round(acc[1])}, ${Math.round(acc[2])})`,
      };
    },
    { sel: selector, ps: pseudo },
  );
}

async function tabUntilFocused(page: Page, targetId: string, maxTabs = 25): Promise<void> {
  for (let i = 0; i < maxTabs; i += 1) {
    await page.keyboard.press('Tab');
    const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
    if (activeId === targetId) {
      return;
    }
  }
  throw new Error(`Could not reach #${targetId} via Tab within ${maxTabs} presses`);
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Onboarding WCAG AA & mobile input checks (${viewport.name} ${viewport.width}x${viewport.height})`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test('homepage (/) meets focus, contrast, 16px input, 44px target, ARIA, and axe-core checks', async ({
      page,
    }) => {
      await page.goto('/');
      const input = page.locator('#invite-code-input');
      await expect(input).toBeVisible();

      // 1. axe-core WCAG 2.1 AA scan on initial state.
      await expectNoAxeViolations(page);

      // 2. Tabbing into #invite-code-input produces a 2px solid focus outline.
      await tabUntilFocused(page, 'invite-code-input');
      const outline = await input.evaluate((el) => {
        const s = window.getComputedStyle(el);
        return { style: s.outlineStyle, width: s.outlineWidth };
      });
      expect(outline.style).toBe('solid');
      expect(outline.width).toBe('2px');

      // 3. Computed font-size equals 16px.
      const fontSize = await input.evaluate((el) => window.getComputedStyle(el).fontSize);
      expect(fontSize).toBe('16px');

      // 4. Touch targets >= 44x44px for header Sign in and form submit buttons.
      for (const selector of ['.wall-signin', '.sketch-hero-actions .button-primary', '.sketch-hero-actions .code-entry button[type="submit"]']) {
        const box = await page.locator(selector).boundingBox();
        expect(box, `Bounding box for ${selector}`).not.toBeNull();
        expect(box!.height, `${selector} height`).toBeGreaterThanOrEqual(44);
        expect(box!.width, `${selector} width`).toBeGreaterThanOrEqual(44);
      }

      // 5. WCAG AA contrast >= 4.5:1 for label, placeholder, and default primary button.
      const labelColors = await getEffectiveColors(page, 'label[for="invite-code-input"]');
      expect(contrastRatio(labelColors.fg, labelColors.bg)).toBeGreaterThanOrEqual(4.5);

      const placeholderColors = await getEffectiveColors(page, '#invite-code-input', '::placeholder');
      expect(contrastRatio(placeholderColors.fg, placeholderColors.bg)).toBeGreaterThanOrEqual(4.5);

      const primaryBtnColors = await getEffectiveColors(page, '.sketch-hero-actions .button-primary');
      expect(contrastRatio(primaryBtnColors.fg, primaryBtnColors.bg)).toBeGreaterThanOrEqual(4.5);

      // 6. Required attributes and empty noValidate submission ARIA + focus behavior.
      await expect(input).toHaveAttribute('required', '');
      await expect(input).toHaveAttribute('aria-required', 'true');

      await page.locator('.sketch-hero-actions .code-entry button[type="submit"]').click();

      const errorAlert = page.locator('#invite-code-input-error[role="alert"]');
      await expect(errorAlert).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      const describedBy = (await input.getAttribute('aria-describedby')) ?? '';
      expect(describedBy.split(/\s+/)).toContain('invite-code-input-error');

      const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
      expect(activeId).toBe('invite-code-input');

      const inputBox = await input.boundingBox();
      const errorBox = await errorAlert.boundingBox();
      expect(inputBox).not.toBeNull();
      expect(errorBox).not.toBeNull();
      expect(errorBox!.y).toBeGreaterThanOrEqual(inputBox!.y + inputBox!.height - 1);

      // Re-run axe-core in error state.
      await expectNoAxeViolations(page);
    });

    test('/join/:code meets focus, contrast, 16px input, 44px target, full-width mobile CTA, ARIA, and axe-core checks', async ({
      page,
    }) => {
      await page.route('**/api/invites/TESTCODE12', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ valid: true, inviterName: 'Sam' }),
        });
      });

      await page.goto('/join/TESTCODE12');
      const input = page.locator('#join-name-input');
      await expect(input).toBeVisible();

      // 1. axe-core WCAG 2.1 AA scan on initial state.
      await expectNoAxeViolations(page);

      // 2. Tabbing into #join-name-input produces a 2px solid focus outline.
      await tabUntilFocused(page, 'join-name-input');
      const outline = await input.evaluate((el) => {
        const s = window.getComputedStyle(el);
        return { style: s.outlineStyle, width: s.outlineWidth };
      });
      expect(outline.style).toBe('solid');
      expect(outline.width).toBe('2px');

      // 3. Computed font-size equals 16px.
      const fontSize = await input.evaluate((el) => window.getComputedStyle(el).fontSize);
      expect(fontSize).toBe('16px');

      // 4. Touch targets >= 44x44px for Sign in and Create passkey button.
      const signInBox = await page.locator('.wall-signin').boundingBox();
      expect(signInBox).not.toBeNull();
      expect(signInBox!.height).toBeGreaterThanOrEqual(44);
      expect(signInBox!.width).toBeGreaterThanOrEqual(44);

      const primaryBtn = page.locator('.join-actions .button-primary');
      const primaryBtnBox = await primaryBtn.boundingBox();
      expect(primaryBtnBox).not.toBeNull();
      expect(primaryBtnBox!.height).toBeGreaterThanOrEqual(44);
      expect(primaryBtnBox!.width).toBeGreaterThanOrEqual(44);

      if (viewport.name === 'mobile') {
        const formRowBox = await page.locator('.join-actions').boundingBox();
        expect(formRowBox).not.toBeNull();
        expect(primaryBtnBox!.width).toBeGreaterThanOrEqual(formRowBox!.width - 2);
      }

      // 5. WCAG AA contrast >= 4.5:1 for placeholder, primary CTA, and helper text.
      const placeholderColors = await getEffectiveColors(page, '#join-name-input', '::placeholder');
      expect(contrastRatio(placeholderColors.fg, placeholderColors.bg)).toBeGreaterThanOrEqual(4.5);

      const primaryBtnColors = await getEffectiveColors(page, '.join-actions .button-primary');
      expect(contrastRatio(primaryBtnColors.fg, primaryBtnColors.bg)).toBeGreaterThanOrEqual(4.5);

      const helpColors = await getEffectiveColors(page, '.join-help');
      expect(contrastRatio(helpColors.fg, helpColors.bg)).toBeGreaterThanOrEqual(4.5);

      // 6. Required attributes and empty submission ARIA + focus + error placement.
      await expect(input).toHaveAttribute('required', '');
      await expect(input).toHaveAttribute('aria-required', 'true');
      const initialDescribedBy = (await input.getAttribute('aria-describedby')) ?? '';
      expect(initialDescribedBy.split(/\s+/)).toContain('join-name-input-help');

      await primaryBtn.click();

      const errorAlert = page.locator('#join-name-input-error[role="alert"]');
      await expect(errorAlert).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      const errorDescribedBy = (await input.getAttribute('aria-describedby')) ?? '';
      expect(errorDescribedBy.split(/\s+/)).toContain('join-name-input-error');
      expect(errorDescribedBy.split(/\s+/)).toContain('join-name-input-help');

      const activeId = await page.evaluate(() => document.activeElement?.id ?? '');
      expect(activeId).toBe('join-name-input');

      const inputBox = await input.boundingBox();
      const errorBox = await errorAlert.boundingBox();
      const helpBox = await page.locator('#join-name-input-help').boundingBox();
      expect(inputBox).not.toBeNull();
      expect(errorBox).not.toBeNull();
      expect(helpBox).not.toBeNull();
      // Error appears directly below input and above helper text.
      expect(errorBox!.y).toBeGreaterThanOrEqual(inputBox!.y + inputBox!.height - 1);
      expect(errorBox!.y).toBeLessThan(helpBox!.y);

      // Re-run axe-core in error state.
      await expectNoAxeViolations(page);
    });

    test('Choose a name prompt (#name-prompt-heading) uses 16px input and FormField ARIA validation', async ({
      page,
    }) => {
      await page.route('**/api/me', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ signedIn: true, displayName: null, invitesLeft: 5 }),
        });
      });

      await page.goto('/');
      const heading = page.locator('#name-prompt-heading');
      await expect(heading).toBeVisible();

      const input = page.locator('#display-name-input');
      await expect(input).toBeVisible();
      expect(await input.evaluate((el) => window.getComputedStyle(el).fontSize)).toBe('16px');
      await expect(input).toHaveAttribute('required', '');
      await expect(input).toHaveAttribute('aria-required', 'true');

      await page.locator('section[aria-labelledby="name-prompt-heading"] button[type="submit"]').click();

      const errorAlert = page.locator('#display-name-input-error[role="alert"]');
      await expect(errorAlert).toBeVisible();
      await expect(input).toHaveAttribute('aria-invalid', 'true');
      const describedBy = (await input.getAttribute('aria-describedby')) ?? '';
      expect(describedBy.split(/\s+/)).toContain('display-name-input-error');
      expect(await page.evaluate(() => document.activeElement?.id ?? '')).toBe('display-name-input');

      await expectNoAxeViolations(page);
    });

    test('/terms and /privacy have one heading, no overflow and no axe violations', async ({ page }) => {
      for (const [path, title] of [['/terms', 'Terms'], ['/privacy', 'Privacy notice']]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
        await expect(page.getByText('A contact address hasn’t been added yet.')).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await expectNoAxeViolations(page);
      }
    });

    test('members who have not agreed are asked for both ticks', async ({ page }) => {
      const me = { signedIn: true, displayName: 'Ada', invitesLeft: 5, country: null };
      await page.route('**/api/me', (route) => route.fulfill({ json: { ...me, needsAgreement: true } }));
      await page.route('**/api/me/agreement', (route) => route.fulfill({ json: { ...me, needsAgreement: false } }));
      await page.goto('/');
      const card = page.getByRole('region', { name: 'Before you carry on' });
      await card.getByLabel('I am 18 or older.').check();
      await card.getByRole('button', { name: 'Confirm' }).click();
      await expect(card.getByRole('alert')).toHaveText('Tick both boxes to continue.');
      await expect(card.locator('#member-terms')).toBeFocused();
      await expectNoAxeViolations(page);
      await card.locator('#member-terms').check();
      await card.getByRole('button', { name: 'Confirm' }).click();
      await expect(card).toBeHidden();
    });
  });
}
