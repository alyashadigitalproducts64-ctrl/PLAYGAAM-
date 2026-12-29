import type { Page } from 'playwright-core';
import type { AutomationStrategy, GameAdapterId } from '../shared/types.ts';

export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CompatibilityCheckResult {
  compatible: boolean;
  hasCanvas: boolean;
  hasIframe: boolean;
  canvasBox: CanvasBox | null;
  blockedByProtection: boolean;
  reason: string | null;
}

export interface GameAdapter {
  id: GameAdapterId;
  label: string;
  defaultStrategy: AutomationStrategy;
  matchesHostname: (hostname: string) => boolean;
  startPatterns: RegExp[];
  inspectCompatibility: (page: Page) => Promise<CompatibilityCheckResult>;
}

const PROTECTION_TEXT_PATTERNS = [
  /verify you are human/i,
  /checking your browser/i,
  /captcha/i,
  /recaptcha/i,
  /hcaptcha/i,
  /access denied/i,
  /please enable cookies and reload/i,
];

const DEFAULT_START_PATTERNS = [
  /^play$/i,
  /^play now$/i,
  /^start$/i,
  /^start game$/i,
  /^continue$/i,
  /^resume$/i,
  /^tap to play$/i,
  /^click to play$/i,
  /^try again$/i,
  /^restart$/i,
  /^new game$/i,
];

export async function findLargestVisibleCanvas(page: Page): Promise<CanvasBox | null> {
  let best: CanvasBox | null = null;
  let bestArea = 0;

  for (const frame of page.frames()) {
    try {
      const canvases = frame.locator('canvas');
      const count = Math.min(await canvases.count(), 12);
      for (let i = 0; i < count; i += 1) {
        const canvas = canvases.nth(i);
        if (!(await canvas.isVisible().catch(() => false))) continue;
        const box = await canvas.boundingBox();
        if (!box || box.width < 120 || box.height < 90) continue;
        const area = box.width * box.height;
        if (area > bestArea) {
          bestArea = area;
          best = {
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
          };
        }
      }
    } catch {
      // Cross-origin or detached frame
    }
  }
  return best;
}

async function detectProtectionGate(page: Page): Promise<string | null> {
  try {
    const bodyText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 4000));
    const title = await page.title().catch(() => '');
    const combined = `${title}\n${bodyText}`;

    // Only flag as blocked if there is no playable canvas alongside the warning text
    const hasCaptchaFrame = page
      .frames()
      .some((f) => /recaptcha|hcaptcha|challenges\.cloudflare\.com/i.test(f.url()));
    if (hasCaptchaFrame) {
      return 'CAPTCHA or anti-bot verification detected. Automated play halted (protections are never bypassed).';
    }

    for (const re of PROTECTION_TEXT_PATTERNS) {
      if (re.test(combined)) {
        return 'Site security or verification gate detected. Automated play halted (protections are never bypassed).';
      }
    }
  } catch {
    // Ignore evaluation errors on transient navigation
  }
  return null;
}

async function sharedInspect(
  page: Page,
  adapterLabel: string,
  requireCanvasStrict: boolean
): Promise<CompatibilityCheckResult> {
  const frameCount = page.frames().length;
  const hasIframe = frameCount > 1;
  const canvasBox = await findLargestVisibleCanvas(page);
  const hasCanvas = canvasBox !== null;

  if (!hasCanvas) {
    const protectionReason = await detectProtectionGate(page);
    if (protectionReason) {
      return {
        compatible: false,
        hasCanvas: false,
        hasIframe,
        canvasBox: null,
        blockedByProtection: true,
        reason: protectionReason,
      };
    }

    if (requireCanvasStrict) {
      return {
        compatible: false,
        hasCanvas: false,
        hasIframe,
        canvasBox: null,
        blockedByProtection: false,
        reason: `${adapterLabel}: No playable HTML5 <canvas> detected on this page. It may require login, Flash/plugins, or unsupported controls.`,
      };
    }

    if (hasIframe) {
      return {
        compatible: true,
        hasCanvas: false,
        hasIframe: true,
        canvasBox: null,
        blockedByProtection: false,
        reason: null,
      };
    }

    return {
      compatible: false,
      hasCanvas: false,
      hasIframe: false,
      canvasBox: null,
      blockedByProtection: false,
      reason: `${adapterLabel}: No playable HTML5 <canvas> or embedded game frame detected on this URL.`,
    };
  }

  return {
    compatible: true,
    hasCanvas: true,
    hasIframe,
    canvasBox,
    blockedByProtection: false,
    reason: null,
  };
}

export const PLAYGAMA_ADAPTER: GameAdapter = {
  id: 'playgama',
  label: 'Playgama',
  defaultStrategy: 'casual-arcade',
  matchesHostname: (hostname) => hostname.toLowerCase().includes('playgama.'),
  startPatterns: DEFAULT_START_PATTERNS,
  inspectCompatibility: (page) => sharedInspect(page, 'Playgama Adapter', false),
};

export const HTML5_CANVAS_ADAPTER: GameAdapter = {
  id: 'html5-canvas',
  label: 'HTML5 Canvas',
  defaultStrategy: 'casual-arcade',
  matchesHostname: (hostname) => {
    const lower = hostname.toLowerCase();
    return (
      lower.includes('poki.') ||
      lower.includes('crazygames.') ||
      lower.includes('itch.io') ||
      lower.includes('itch.zone') ||
      lower.includes('gamepix.') ||
      lower.includes('gamedistribution.') ||
      lower.includes('coolmathgames.') ||
      (lower.includes('yandex.') && lower.includes('games'))
    );
  },
  startPatterns: DEFAULT_START_PATTERNS,
  inspectCompatibility: (page) => sharedInspect(page, 'HTML5 Canvas Adapter', false),
};

export const GENERIC_WEB_ADAPTER: GameAdapter = {
  id: 'generic-web',
  label: 'Generic HTML5',
  defaultStrategy: 'casual-arcade',
  matchesHostname: () => true,
  startPatterns: DEFAULT_START_PATTERNS,
  inspectCompatibility: (page) => sharedInspect(page, 'Generic HTML5 Adapter', true),
};

const ADAPTERS: GameAdapter[] = [PLAYGAMA_ADAPTER, HTML5_CANVAS_ADAPTER, GENERIC_WEB_ADAPTER];

export function resolveAdapterForUrl(rawUrl: string): GameAdapter {
  try {
    const parsed = new URL(rawUrl);
    return ADAPTERS.find((a) => a.matchesHostname(parsed.hostname)) ?? GENERIC_WEB_ADAPTER;
  } catch {
    return GENERIC_WEB_ADAPTER;
  }
}

export function getAdapterById(id: GameAdapterId | null | undefined): GameAdapter {
  return ADAPTERS.find((a) => a.id === id) ?? GENERIC_WEB_ADAPTER;
}
