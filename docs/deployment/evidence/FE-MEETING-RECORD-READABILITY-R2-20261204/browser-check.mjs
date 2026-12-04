// Local, intercepted browser regression. Never supplies credentials to a hosted BFF.
import { chromium, expect } from '@playwright/test';
import { tsImport } from 'tsx/esm/api';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../../../', import.meta.url);
const { installContainedLoopbackAuth, installContainedLoopbackAuthAuthority } = await tsImport(new URL('e2e/helpers/auth.ts', root).href, import.meta.url);
const fixtures = JSON.parse(readFileSync(new URL('original-shapes.json', import.meta.url), 'utf8')).meetings;
const base = 'http://127.0.0.1:4189';
const server = spawn(process.execPath, [fileURLToPath(new URL('node_modules/vite/bin/vite.js', root)), 'preview', '--host', '127.0.0.1', '--port', '4189', '--strictPort'], {
  cwd: fileURLToPath(root), stdio: ['ignore', 'pipe', 'pipe'], env: {
    ...process.env, VITE_BFF_MODE: 'live', VITE_BFF_BASE_URL: 'https://api.dev.mvl-cap.tw',
    VITE_BFF_FALLBACK: 'strict', VITE_BFF_REAL_WRITES: 'false',
    VITE_GCP_IDENTITY_API_KEY: 'AIza01234567890123456789012345678901234',
    VITE_GCP_IDENTITY_PROJECT_ID: 'pantheon-dev-20260902',
    VITE_GCP_IDENTITY_AUTH_DOMAIN: 'pantheon-dev-20260902.firebaseapp.com',
  },
});
let serverOutput = '';
server.stdout.on('data', (v) => { serverOutput += v; });
server.stderr.on('data', (v) => { serverOutput += v; });
const stop = () => server.kill('SIGTERM');
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
let browser;
const results = [];
try {
  for (let attempt = 0; attempt < 80; attempt++) {
    try { if ((await fetch(base)).ok) break; } catch {}
    if (server.exitCode !== null) throw new Error(serverOutput);
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (attempt === 79) throw new Error(`Preview did not start: ${serverOutput}`);
  }
  browser = await chromium.launch({ headless: true });
  for (const locale of ['en-US', 'zh-TW']) for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 } });
    const page = await context.newPage();
    const reads = [];
    const writes = [];
    await page.addInitScript((language) => localStorage.setItem('pantheon.locale', language), locale);
    await installContainedLoopbackAuth(page, { pageBaseUrl: base });
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      if (!p.startsWith('/bff/') && !p.startsWith('/api/')) return route.fallback();
      const method = route.request().method();
      const json = (body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': route.request().headers().origin ?? '*', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': '*' }, body: JSON.stringify(body) });
      if (method === 'OPTIONS') return json({});
      if (method !== 'GET') { writes.push(p); return route.abort(); }
      if (p.startsWith('/bff/management/meetings')) reads.push(`${p}${url.search}`);
      const closedDeadLetterMt1 = {
        ...fixtures[2],
        meeting_id: 'mtg-ce73f5966e7f23be',
        meeting_type: 'MT-1',
        status: 'closed',
        effective_status: 'closed',
        execution_state: { status: 'dead_letter' },
        round: 2,
        closed_at: '2026-11-22T13:39:47Z',
        outcome: 'proposals_issued',
        conclusion: { proposal_count: 1, adopted_action_count: 0, rejected_action_count: 0, has_dissent_memo: true, convened_by_kind: 'persona' },
        proposals: [{ proposal_id: 'prop-ce73-1', kind: 'pool_adjustment', sponsor_persona_id: 'persona-qinghe', downstream: { status: 'pending_review' } }],
        synthesis: { outcome: 'proposals_issued', dissent_memo_id: 'memo-dissent-ce73', proposals: [{ proposal_id: 'prop-ce73-1', kind: 'pool_adjustment', sponsor_persona_id: 'persona-qinghe', downstream: { status: 'pending_review' } }] },
      };
      const detailFixtures = [...fixtures, closedDeadLetterMt1];
      const found = detailFixtures.find((m) => p === `/bff/management/meetings/${m.meeting_id}`);
      if (found) return json({ status: 'ok', owner: 'consultation', data: found });
      if (p === '/bff/management/meetings') {
        const extraFailedMt1 = {
          ...fixtures[0],
          meeting_id: 'mtg-7087ea03a30a391a',
          meeting_type: 'MT-1',
          status: 'convened',
          effective_status: 'execution_failed',
          execution_state: { status: 'dead_letter' },
        };
        const allItems = [fixtures[0], extraFailedMt1, closedDeadLetterMt1, fixtures[1], fixtures[2]];
        const typeParam = (url.searchParams.get('type') ?? '').trim();
        const items = typeParam ? allItems.filter((item) => item.meeting_type === typeParam) : allItems;
        return json({ status: 'ok', data: { items, next_cursor: null, summary: { dead_letter_count: 0 } } });
      }
      if (p === '/bff/events/stream') return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': connected\n\n' });
      return json({ status: 'ok', data: { items: [] } });
    });
    await installContainedLoopbackAuthAuthority(page, { pageBaseUrl: base });
    await page.goto(`${base}/management/meetings?tab=history`);
    const bannerText = page.getByTestId('meetings-failed-text');
    const toggle = page.getByTestId('meetings-toggle-failed');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(bannerText).toHaveText(locale === 'zh-TW' ? '預設已隱藏 2 場執行失敗的會議。' : '2 meetings with execution failures are hidden by default.');
    await expect(toggle).toHaveText(locale === 'zh-TW' ? '顯示執行失敗會議（2）' : 'Show failed meetings (2)');
    await expect(bannerText).not.toContainText(/未開成|did not convene/);
    await expect(page.getByTestId('meeting-history-row-mtg-ce73f5966e7f23be')).toBeVisible();
    await expect(page.getByTestId('meeting-execution-failed-mtg-ce73f5966e7f23be')).toHaveCount(0);
    await expect(page.getByTestId('meeting-outcome-mtg-ce73f5966e7f23be')).toContainText(locale === 'zh-TW' ? '已提出提案' : 'Proposals issued');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('meeting-history-row-mtg-ce73f5966e7f23be')).toBeVisible();
    await page.getByTestId('meetings-tab-upcoming').click();
    await expect(page.getByTestId('meeting-row-mtg-ce73f5966e7f23be')).toHaveCount(0);
    await expect(page.getByTestId(`meeting-execution-failed-${fixtures[0].meeting_id}`)).toHaveText(locale === 'zh-TW' ? '執行失敗' : 'Execution failed');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('meetings-type-filter-MT-2').click();
    await expect(bannerText).toHaveText(locale === 'zh-TW' ? '預設已隱藏 1 場執行失敗的會議。' : '1 meetings with execution failures are hidden by default.');
    await expect(toggle).toHaveText(locale === 'zh-TW' ? '顯示執行失敗會議（1）' : 'Show failed meetings (1)');
    await page.getByTestId('meetings-type-filter-MT-6').click();
    await expect(page.getByTestId('meetings-failed-banner')).toHaveCount(0);
    await page.getByTestId('meetings-type-filter-MT-2').click();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId(`meeting-execution-failed-${fixtures[0].meeting_id}`)).toHaveText(locale === 'zh-TW' ? '執行失敗' : 'Execution failed');
    await expect(bannerText).not.toContainText(/未開成|did not convene/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    // Normal list navigation, followed by the two original direct URLs and the real closed + raw dead_letter case.
    for (const [index, m] of fixtures.entries()) {
      const before = reads.filter((p) => p === `/bff/management/meetings/${m.meeting_id}`).length;
      if (index === 0) await page.getByTestId(`meeting-link-${m.meeting_id}`).click();
      else await page.goto(`${base}/management/meetings/${m.meeting_id}`);
      await expect(page.getByTestId('meeting-detail-header')).toBeVisible();
      await expect(page.getByTestId('meeting-detail-header')).not.toContainText(/未開成|did not convene/);
      await expect(page.getByTestId('meeting-round-1')).toContainText('Saved discussion position');
      await page.getByTestId('meeting-round-1').getByRole('link').first().click();
      const source = page.getByTestId(`case-file-item-${m.case_file_items[0].item_id}`);
      await expect(source).toBeVisible();
      if (index === 1) {
        await expect(source).toContainText(locale === 'zh-TW' ? '引用的內容目前無法取得' : 'The cited content is unavailable');
        await expect(source.locator('details')).not.toHaveAttribute('open');
        await expect(source.locator('details')).toContainText('http_404');
      } else {
        await expect(page.getByTestId('meeting-historical-search-source')).toHaveCount(3);
        await expect(source).toContainText(locale === 'zh-TW' ? '未附目前的來源驗證' : 'does not include current source verification');
      }
      await expect(source).not.toContainText(/測試資料|test data|ineligible/i);
      expect(reads.filter((p) => p === `/bff/management/meetings/${m.meeting_id}`).length - before).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      if (index === 0) {
        mkdirSync(new URL('browser/', import.meta.url), { recursive: true });
        await page.screenshot({ path: fileURLToPath(new URL(`browser/${locale}-${width}.png`, import.meta.url)), fullPage: true });
      }
    }
    const ceBefore = reads.filter((p) => p === '/bff/management/meetings/mtg-ce73f5966e7f23be').length;
    await page.goto(`${base}/management/meetings/mtg-ce73f5966e7f23be`);
    await expect(page.getByTestId('meeting-detail-header')).toBeVisible();
    await expect(page.getByTestId('meeting-detail-header')).not.toContainText(locale === 'zh-TW' ? '執行失敗' : 'Execution failed');
    await expect(page.getByTestId('meeting-detail-outcome')).toContainText(locale === 'zh-TW' ? '已提出提案' : 'Proposals issued');
    await expect(page.getByTestId('meeting-round-1')).toBeVisible();
    await expect(page.getByTestId('meeting-round-2')).toBeVisible();
    await expect(page.getByTestId('detail-proposal-prop-ce73-1')).toBeVisible();
    await expect(page.getByTestId('meeting-detail-execution-state')).toContainText('dead_letter');
    expect(reads.filter((p) => p === '/bff/management/meetings/mtg-ce73f5966e7f23be').length - ceBefore).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(writes).toEqual([]);
    results.push({ locale, width, outcome: 'passed', reads, writes });
    await context.close();
  }
  writeFileSync(new URL('browser/readback.json', import.meta.url), JSON.stringify({ boundary: 'local built frontend; intercepted historical shape fixtures; no hosted acceptance claim', results }, null, 2) + '\n');
  console.log('Passed four browser sessions: list navigation, three original detail shapes, 390/1440px, en-US/zh-TW, one detail GET, zero writes.');
} finally {
  await browser?.close();
  stop();
  if (server.exitCode === null) await once(server, 'exit');
}
