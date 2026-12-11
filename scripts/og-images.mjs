// Renders the 1200x630 share images (public/og/*.png) with the Playwright Chromium already used for tests.
// Run after changing a tool's name or one-liner: `pnpm og`. The PNGs are committed.
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tools } from '../src/registry.ts';
import { config } from '../src/config.ts';

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const page = (title, line) => `<!doctype html><html><body style="margin:0;width:1200px;height:630px;display:flex;flex-direction:column;justify-content:space-between;
  box-sizing:border-box;padding:72px 80px;background:#fbfaf7;color:#1d1d1b;font-family:-apple-system,'Segoe UI',Roboto,sans-serif;border-left:24px solid #1f6f5c">
  <div style="font-size:30px;font-weight:700;color:#1f6f5c">${esc(config.name)}</div>
  <div><div style="font-size:76px;font-weight:800;line-height:1.05;letter-spacing:-1px">${esc(title)}</div>
  <div style="font-size:36px;line-height:1.3;margin-top:28px;color:#3d3d38;max-width:1000px">${esc(line)}</div></div>
  <div style="font-size:26px;color:#5d5d57">Free · Runs in your browser · Nothing is uploaded</div></body></html>`;

const out = new URL('../public/og/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 1200, height: 630 } });
const items = [['home', config.tagline, config.description], ['radar', 'DE Tools Radar', "Open-source data tools: what each solves, when not to choose it, and its real license."], ['lab', 'DE Tools Lab', 'Small tools for real engineering problems. Each one explains the reason, not just the difference.'], ...tools.filter((t) => t.status === 'live' && !t.href).map((t) => [t.id, t.name, t.oneLiner])];
for (const [id, title, line] of items) {
  await p.setContent(page(title, line));
  await p.screenshot({ path: `${out}${id}.png` });
  console.log(`✓ og/${id}.png`);
}
await browser.close();
