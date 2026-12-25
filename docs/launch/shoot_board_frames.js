const path = require('path'), fs = require('fs'), crypto = require('crypto');
const [eng, src, out] = process.argv.slice(2);
const { chromium } = require(path.join(eng, 'playwright'));
(async () => {
  const seen = new Set(); const files = [];
  for (const f of fs.readdirSync(src).sort()) {
    const h = crypto.createHash('md5').update(fs.readFileSync(path.join(src, f), 'utf8').replace(/\d+(\.\d+)? min|\d+k? tokens/g, '')).digest('hex');
    if (!seen.has(h)) { seen.add(h); files.push(f); }
  }
  let b;
  try { b = await chromium.launch(); } catch { b = await chromium.launch({ channel: 'chrome' }); }
  const p = await b.newPage({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 });
  let i = 0;
  for (const f of files) {
    await p.goto('file:///' + path.join(src, f).replace(/\\/g, '/'));
    await p.screenshot({ path: path.join(out, `f-${String(++i).padStart(3, '0')}.png`) });
  }
  const h = await p.evaluate(() => document.documentElement.scrollHeight);
  console.log(files.length, 'frames; last page height', h);
  await p.screenshot({ path: path.join(out, 'full-last.png'), fullPage: true });
  await b.close();
})().catch(e => { console.error(String(e).slice(0, 600)); process.exit(1); });
