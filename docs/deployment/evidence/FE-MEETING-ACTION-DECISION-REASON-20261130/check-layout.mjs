import { createRequire } from 'node:module';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const require = createRequire(process.cwd() + '/package.json');
const { createServer } = await import(process.cwd() + '/node_modules/vite/dist/node/index.js');
const { chromium } = require('@playwright/test');
let browser;
const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false }, plugins: [{
  name: 'temporary-meeting-layout-check',
  configureServer(s) {
    s.middlewares.use('/__meeting-layout', async (_req, res) => {
      res.setHeader('Content-Type', 'text/html');
      res.end(await s.transformIndexHtml('/__meeting-layout', '<html><body><div id="root" style="padding:16px;max-width:900px"></div><script type="module" src="/@id/virtual:meeting-layout"></script></body></html>'));
    });
  },
  resolveId(id) { if (id === 'virtual:meeting-layout') return '\0meeting-layout'; },
  load(id) {
    if (id !== '\0meeting-layout') return;
    return `import React from 'react';
      import { createRoot } from 'react-dom/client';
      import i18n from '/src/i18n/index.ts';
      import '/src/index.css';
      import { CaseFileViewPanel } from '/src/management/components/case-file/CaseFileViewPanel.tsx';
      import { meetingActionView, meetingActionTickets, meetingActionReasons } from '/src/management/components/case-file/__tests__/fixtures.ts';
      await i18n.changeLanguage(new URL(location.href).searchParams.get('locale') || 'zh-TW');
      const stress = new URL(location.href).searchParams.has('stress');
      const view = stress ? { ...meetingActionView, decisions: meetingActionView.decisions.map(d => ({ ...d, reason: d.reason ? d.reason + '\\n' + 'x'.repeat(400) : undefined })) } : meetingActionView;
      window.meetingFixture = { meetingActionTickets, meetingActionReasons };
      createRoot(document.getElementById('root')).render(React.createElement(CaseFileViewPanel, {view,scope:'layout',testId:'v'}));`;
  },
}] });
const results = [];
try {
  await server.listen();
  const address = server.httpServer.address();
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  for (const width of [320, 1280]) for (const locale of ['zh-TW', 'en-US']) for (const stress of [false, true]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`http://127.0.0.1:${address.port}/__meeting-layout?locale=${locale}${stress ? '&stress=1' : ''}`);
    await page.getByTestId('v-decision-2-reason').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const metrics = await page.evaluate(() => [0,1,2].map(n => {
      const row = document.querySelector(`[data-testid="v-decision-${n}"]`);
      const reason = document.querySelector(`[data-testid="v-decision-${n}-reason"]`);
      return { n, rowWidth: row.clientWidth, rowScrollWidth: row.scrollWidth, reasonWidth: reason.clientWidth, reasonScrollWidth: reason.scrollWidth, whiteSpace: getComputedStyle(reason).whiteSpace };
    }));
    for (const m of metrics) {
      assert(m.rowScrollWidth <= m.rowWidth + 1, JSON.stringify({ width, locale, stress, ...m }));
      assert(m.reasonScrollWidth <= m.reasonWidth + 1);
      assert.equal(m.whiteSpace, 'pre-wrap');
    }
    const fixture = await page.evaluate(() => window.meetingFixture);
    for (const [n, ticket] of fixture.meetingActionTickets.entries()) {
      assert((await page.getByTestId(`v-decision-${n}-reason`).textContent()).includes(fixture.meetingActionReasons[n]));
      await page.getByTestId(`v-decision-${n}-cite-${ticket}`).click();
      assert.equal(await page.evaluate(() => document.activeElement.id), `cf-layout-${ticket}`);
    }
    if (!stress) await page.screenshot({ path: `/tmp/fe-meeting-${locale}-${width}.png`, fullPage: true });
    results.push({ width, locale, stress, metrics, independentCitationFocus: 'passed' });
  }
  assert.deepEqual(errors, []);
  await writeFile('/tmp/fe-meeting-browser-results.json', JSON.stringify({ source: 'synthetic public DTO rendered through the existing component and repo Vite/CSS', results, pageErrors: errors }, null, 2) + '\n');
  console.log(JSON.stringify({ passed: results.length, viewports: [320,1280], locales: ['zh-TW','en-US'], source: 'synthetic public DTO' }));
} finally {
  await browser?.close();
  await server.close();
}
