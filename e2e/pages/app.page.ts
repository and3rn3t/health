import { type Locator, type Page, errors, expect } from '@playwright/test';

const LABEL_BY_TAB = {
  dashboard: 'Dashboard',
  'gait-analysis': 'Gait Analysis',
  'lidar-posture': 'LiDAR & Posture',
  'fall-risk': 'Fall Risk',
  settings: 'Settings',
} as const;

/** Pages that are in the app's main file, so they never show a loading skeleton. */
const PAGES_WITHOUT_SKELETON: ReadonlySet<keyof typeof LABEL_BY_TAB> = new Set([
  'gait-analysis',
  'lidar-posture',
]);

/** Reusable page object for the main VitalSense app shell. */
export class AppPage {
  readonly page: Page;

  /* ── Navigation ── */
  readonly sidebar: Locator;
  readonly sidebarToggle: Locator;
  readonly mainContent: Locator;

  /* ── Sidebar items (desktop) ── */
  readonly dashboardLink: Locator;
  readonly gaitLink: Locator;
  readonly lidarLink: Locator;
  readonly fallRiskLink: Locator;
  readonly settingsLink: Locator;

  /* ── Mobile nav ── */
  readonly mobileTabBar: Locator;

  constructor(page: Page) {
    this.page = page;

    this.sidebar = page.locator('aside[aria-label="Primary navigation"]');
    this.sidebarToggle = page.getByRole('button', {
      name: 'Toggle Navigation',
    });
    this.mainContent = page.locator('main#main-content');
    // Route label is exposed on main content via aria-label in RootLayout

    this.dashboardLink = this.sidebar.getByRole('link', { name: /Dashboard/i });
    this.gaitLink = this.sidebar.getByRole('link', { name: /Gait Analysis/i });
    this.lidarLink = this.sidebar.getByRole('link', {
      name: /LiDAR & Posture/i,
    });
    this.fallRiskLink = this.sidebar.getByRole('link', { name: /Fall Risk/i });
    this.settingsLink = this.sidebar.getByRole('link', { name: /Settings/i });

    this.mobileTabBar = page.locator('nav[aria-label="Main navigation"]');
  }

  /**
   * Two-step wait: the skeleton may never render (fast load) or be too brief to
   * catch with a hidden-only wait. Only a timeout on the "visible" step means
   * "never appeared"; any other Playwright error is rethrown.
   */
  private async waitForSuspenseSkeleton(): Promise<void> {
    const skeleton = this.page.getByLabel('Loading content');
    try {
      await skeleton.waitFor({ state: 'visible', timeout: 2_000 });
    } catch (error: unknown) {
      if (error instanceof errors.TimeoutError) return;
      throw error;
    }
    await skeleton.waitFor({ state: 'hidden', timeout: 15_000 });
  }

  async goto(): Promise<void> {
    await this.page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(this.mainContent.first()).toBeVisible();
    // Wait for any Suspense boundary (lazy-loaded route components) to resolve.
    // Chromium resolves domcontentloaded faster than other browsers, so without
    // this guard, assertions run before React has rendered route content.
    // Two-step: first wait for skeleton to appear (it may be too brief to catch
    // with hidden-only wait), then wait for it to disappear.
    await this.waitForSuspenseSkeleton();
  }

  /**
   * Navigate to a route by URL — works on all viewports including mobile
   * where the sidebar is collapsed and sidebar links are not clickable.
   *
   * Use `clickSidebarItem()` when the test specifically exercises sidebar
   * interaction. Use `navigateTo()` for everything else.
   */
  async navigateTo(
    tab:
      'dashboard' | 'gait-analysis' | 'lidar-posture' | 'fall-risk' | 'settings'
  ): Promise<void> {
    const pathByTab: Record<typeof tab, string> = {
      dashboard: '/',
      'gait-analysis': '/gait-analysis',
      'lidar-posture': '/lidar-posture',
      'fall-risk': '/fall-risk',
      settings: '/settings',
    };
    await this.page.goto(pathByTab[tab], { waitUntil: 'domcontentloaded' });
    await expect(this.mainContent).toBeVisible();
    if (PAGES_WITHOUT_SKELETON.has(tab)) {
      await expect(
        this.mainContent.getByRole('heading', { level: 1 })
      ).toBeVisible();
      return;
    }
    // Wait for Suspense boundaries to resolve — each route lazy-loads its
    // component, showing <DashboardSkeleton aria-label="Loading content"> until
    // the chunk arrives. Chromium fires domcontentloaded before React renders,
    // so without this wait the assertions run against an empty shell.
    // Two-step: first wait for skeleton to appear (short timeout handles the
    // case where content loads so fast the skeleton is never rendered), then
    // wait for skeleton to disappear.
    await this.waitForSuspenseSkeleton();
  }

  /**
   * Click a sidebar item directly (for testing sidebar interaction).
   * Opens the sidebar first if collapsed so clicks aren't intercepted.
   */
  async clickSidebarItem(
    tab:
      'dashboard' | 'gait-analysis' | 'lidar-posture' | 'fall-risk' | 'settings'
  ): Promise<void> {
    // Mobile has no persistent sidebar — use the bottom tab bar instead
    if (await this.mobileTabBar.isVisible()) {
      await this.mobileNavigateTo(LABEL_BY_TAB[tab]);
      return;
    }
    // Ensure sidebar is expanded so items are clickable
    const toggle = this.sidebarToggle;
    if ((await toggle.count()) > 0) {
      const expanded = await toggle.getAttribute('aria-expanded');
      if (expanded !== 'true') {
        await toggle.click();
      }
    }
    const linkByTab: Record<typeof tab, Locator> = {
      dashboard: this.dashboardLink,
      'gait-analysis': this.gaitLink,
      'lidar-posture': this.lidarLink,
      'fall-risk': this.fallRiskLink,
      settings: this.settingsLink,
    };
    await linkByTab[tab].click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  /** Navigate using mobile bottom tabs. */
  async mobileNavigateTo(label: string): Promise<void> {
    await this.mobileTabBar
      .getByRole('link', { name: new RegExp(label, 'i') })
      .click();
    await this.page.waitForLoadState('domcontentloaded');
  }

  /** Assert the route label exposed on main content matches the expected tab. */
  async expectActiveTab(label: string | RegExp): Promise<void> {
    await expect(this.mainContent).toHaveAttribute('aria-label', label);
  }

  /** Assert no JS errors were thrown. Returns collected errors for manual checks. */
  collectErrors(): string[] {
    const errors: string[] = [];
    this.page.on('pageerror', (err) => {
      const message = err.message;
      const lower = message.toLowerCase();
      if (
        lower.includes('websocket') ||
        lower.includes('ws://') ||
        lower.includes('wss://') ||
        lower.includes('connecting state') ||
        // Firefox dead-object error — browser-internal, not an app crash
        lower.includes('an attempt was made to use an object that is not')
      ) {
        return;
      }
      errors.push(message);
    });
    return errors;
  }
}
