import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import lighthouse from 'lighthouse';
import desktop from 'lighthouse/core/config/desktop-config.js';
import { launch } from 'chrome-launcher';
import { PDFDocument } from 'pdf-lib';
import { presets, routeName, routes, selected, site, themes, withBrowser, withPreview } from './preview.mjs';

const { values } = parseArgs({ options: {
  only: { type: 'string' }, route: { type: 'string' }, preset: { type: 'string' },
} });
const parts = selected(values.only, ['axe','layout','scripts','lighthouse'], 'a check');
const pages = selected(values.route, routes, 'a route');
const devices = selected(values.preset, Object.keys(presets), 'a preset');
const widths = { desktop: [768,1024,1440], mobile: [320,390] };
const reports = join(site, 'reports');
await mkdir(reports, { recursive: true });
const acts = ['start','one-photo','blocks','scores','answers','look'];
const sheet = ['split','filters','models','learning','errors','limits','continue'];
const activities = ['convolution','shape-walk','augmentation','matrix','grad-cam','curves'];

function report(label, data) {
  return writeFile(join(reports, `${label}.json`), JSON.stringify(data, null, 2), 'utf8');
}

async function scan(page, label) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']).analyze();
  if (violations.length) {
    await report(`axe-${label}`, violations);
    throw Error(`${label}: ${violations.map(issue => issue.id).join(', ')}`);
  }
}

async function readWithoutScripts(page, route) {
  const main = page.locator('main');
  await main.getByRole('heading', { level: 1 }).first().waitFor();
  assert.ok((await main.innerText()).trim().length > 40, `${route}: missing text`);
  const ids = route === '/' ? [...acts,...sheet] : route === '/lab/' ? activities : [];
  for (const id of ids) {
    const section = page.locator(`#${id}`);
    await section.waitFor();
    assert.ok((await section.innerText()).trim(), `Missing static text at #${id}`);
  }
  if (route === '/talk/') {
    const slides = main.locator('section.talk-slide:visible');
    assert.equal(await slides.count(), 16);
    for (const slide of await slides.all()) {
      await slide.getByRole('heading').first().waitFor();
      await slide.locator('summary').first().click();
      assert.ok(await slide.locator('details[open]').count());
    }
  }
  if (route === '/paper/') {
    const text = (await main.innerText()).replaceAll(',', '');
    for (const count of ['1174690','11177538','451','566','600']) assert.ok(text.includes(count), count);
  }
}

async function quiet(page) {
  await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const running = () => document.getAnimations().filter(a => a.playState === 'running');
    const pending = running();
    for (const a of pending) {
      const target = a.effect?.target;
      if (!(a instanceof CSSTransition && a.transitionProperty === 'opacity' &&
        target?.matches('#journey[data-tier="still"] .j-stills > .j-poster') &&
        a.effect.getTiming().duration <= 350)) {
        throw Error(`Unexpected animation in still mode: ${a.animationName || a.transitionProperty || a.id}`);
      }
    }
    if (pending.length) {
      await Promise.race([
        Promise.all(pending.map(a => a.finished.catch(() => undefined))),
        new Promise((_, reject) => setTimeout(() => reject(Error('Poster fade did not end')), 900)),
      ]);
    }
    if (running().length) throw Error('Animation runs after still posters settled');
  });
}

async function still(page) {
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-still'));
  await page.evaluate(() => document.fonts.ready);
  await quiet(page);
  await page.evaluate(() => scrollTo({ top: innerHeight, behavior: 'instant' }));
  await quiet(page);
}

async function liteMotion(page) {
  const host = page.locator('#journey');
  await host.locator('[data-act]').first().waitFor();
  // The film comes first on the page.
  await host.evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  // The scroll above can start the light renderer. A visitor must see the poster or the points.
  await page.waitForFunction(() => {
    const seen = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const image = document.querySelector('.j-stills [data-poster="pets"][data-on] img');
    if (image?.naturalWidth && seen(image)) return true;
    const canvas = document.querySelector('#journey canvas[data-surface="lite"]');
    if (!canvas?.width || !seen(canvas)) return false;
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let points = 0;
    for (let k = 3; k < data.length; k += 4) if (data[k]) points++;
    return points > 100;
  }, null, { timeout: 15000 });
  // Two fractional holds ensure the canvas itself is on screen for both shots.
  const at = async fraction => {
    await page.evaluate(v => {
      const act = document.getElementById('start');
      scrollTo({top:scrollY+act.getBoundingClientRect().top+(act.offsetHeight-innerHeight)*v,behavior:'instant'});
    }, fraction);
    await page.waitForFunction(() => document.querySelector('#journey')?.dataset.tier === 'lite');
    const desired = Math.round(100 * (fraction-.16)/(.95-.16));
    await page.waitForFunction(v => Math.abs(document.querySelector('#j-form').valueAsNumber-v)<=2, desired);
    const canvas = host.locator('canvas[data-surface="lite"]');
    const png = await canvas.evaluate(el => {
      const data = el.getContext('2d').getImageData(0,0,el.width,el.height).data;
      let occupied=0;
      for(let k=3;k<data.length;k+=4) if(data[k]) occupied++;
      if(occupied<100) throw Error('Empty point canvas');
      return el.toDataURL('image/png');
    });
    return { png, shot: await canvas.screenshot() };
  };
  const a=await at(.35), b=await at(.78);
  assert.notEqual(a.png,b.png,'2D drawing buffer did not change on scroll');
  assert.ok(!a.shot.equals(b.shot),'Canvas screenshots did not change on scroll');
}

// The film plays by itself for every visitor. Its pause button works, and the choice is kept.
async function checkFilm(page) {
  const film = page.locator('#film');
  const state = value => page.waitForFunction(v => document.querySelector('#film')?.dataset.state === v, value, { timeout: 15000 });
  const shot = () => film.locator('canvas').first().screenshot();
  await page.evaluate(() => scrollTo(0, 0));
  await state('playing');
  const first = await shot();
  await page.waitForFunction(start => Math.abs(document.querySelector('#film input[type=range]').valueAsNumber - start) > 0,
    await film.locator('input[type=range]').evaluate(el => el.valueAsNumber));
  await page.waitForTimeout(2500);
  assert.ok(!first.equals(await shot()), 'The film picture does not change');
  // The film follows the theme at once. The first canvas pixel shows its ground colour.
  for (const [theme, dark] of [['dark', true], ['light', false]]) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.waitForFunction(want => {
      const pixel = document.querySelector('#film canvas')?.getContext('2d')?.getImageData(1, 1, 1, 1).data;
      return pixel && (pixel[0] < 90) === want;
    }, dark);
  }
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  await film.getByRole('button', { name: /pause/i }).click();
  await state('paused');
  const held = await shot();
  await page.waitForTimeout(700);
  assert.ok(held.equals(await shot()), 'The film moves while it is paused');
  await page.reload();
  await state('paused');
  await film.getByRole('button', { name: /play/i }).click();
  await state('playing');
  await page.evaluate(() => localStorage.removeItem('cats-dogs-film'));
}

async function chooseMotion(page) {
  const moving = value => page.waitForFunction(on => document.documentElement.hasAttribute('data-still') !== on, value);
  await page.evaluate(() => scrollTo(0, 0));
  await page.getByRole('button', { name:'Turn motion on' }).click();
  await moving(true);
  await page.reload();
  await moving(true);
  await page.getByRole('button', { name:'Pause motion' }).click();
  await moving(false);
}

async function checkTalk(page) {
  const slides = page.locator('section.talk-slide');
  const ids = await slides.evaluateAll(nodes => nodes.map(node => node.id));
  assert.equal(ids.length, 16);
  for (const [key,index] of [['ArrowRight',1],['End',15],['Home',0]]) {
    await page.keyboard.press(key);
    await page.waitForURL(url => url.hash === '#' + ids[index]);
    await page.locator(`#${ids[index]} :is(h1,h2,h3):focus`).waitFor();
    assert.equal(await slides.filter({visible:true}).count(), 1);
  }
  await page.keyboard.press('o');
  await page.locator(`a[href$="#${ids[7]}"]:visible`).last().click();
  await page.waitForURL(url => url.hash === '#' + ids[7]);
  await page.goBack();
  await page.locator(`#${ids[0]}`).waitFor();
  const more=page.getByRole('button',{name:'More',exact:true});
  const phone=await more.isVisible();
  const opener=phone?more:page.getByRole('button',{name:'Notes',exact:true});
  await opener.click();
  if(phone) await page.getByRole('button',{name:'Speaker notes'}).click();
  await page.locator('[data-panel="notes"]').waitFor();
  await page.keyboard.press('Escape');
  assert.ok(await opener.evaluate(el=>el===document.activeElement),'Focus did not return to the opener');
}

async function checkUpload(page) {
  const group=page.locator('#convolution').locator('xpath=ancestor-or-self::*[self::section or self::article or @role="region"][1]');
  await group.scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle');
  const bytes=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=96;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#0cdf26';ctx.fillRect(0,0,96,96);
    return canvas.toDataURL().split(',')[1];
  });
  const requests=[];
  const record=req=>{if(/^https?:/.test(req.url())) requests.push(req.url());};
  page.on('request',record);
  try {
    await group.locator('input[type=file]').setInputFiles({
      name:'green.png',mimeType:'image/png',buffer:Buffer.from(bytes,'base64'),
    });
    await page.waitForFunction(()=>[...document.querySelectorAll('#convolution canvas')].some(canvas=>{
      const c=canvas.getContext('2d')?.getImageData(48,48,1,1).data;
      return c && c[0]===12 && c[1]===223 && c[2]===38;
    }));
    await page.waitForTimeout(250);
    assert.deepEqual(requests,[],'Photo selection started a request');
  } finally {page.off('request',record);}
}

async function browserCheck(browser, origin, job) {
  const {route,preset,theme,part,width,mode,label}=job;
  const ctx=await browser.newContext({
    viewport:{...presets[preset],width},colorScheme:theme,serviceWorkers:'block',
    reducedMotion:mode==='still'||part==='layout'?'reduce':'no-preference',
    javaScriptEnabled:mode!=='static',hasTouch:preset==='mobile',
  });
  const errors=[];
  try {
    const page=await ctx.newPage();page.setDefaultTimeout(8000);
    page.on('console',msg=>{
      if(msg.type()!=='error') return;
      if(route==='/404' && msg.location().url===origin+'/404' && /\b404\b/.test(msg.text())) return;
      errors.push(msg.text());
    });
    page.on('pageerror',e=>errors.push(e.message));
    page.on('requestfailed',req=>{
      if(req.failure()?.errorText!=='net::ERR_ABORTED') errors.push(`Failed request ${req.url()}`);
    });
    page.on('request',req=>{
      if(/^https?:/.test(req.url()) && new URL(req.url()).origin!==origin) errors.push(`Remote request ${req.url()}`);
    });
    page.on('response',res=>{
      if(res.status()>=400 && !(route==='/404' && res.url()===origin+route && res.status()===404)) {
        errors.push(`${res.status()} ${res.url()}`);
      }
    });
    // axe reads a held film frame. A line in the middle of a fade has no fixed contrast.
    const res=await page.goto(origin+route+(mode==='fallback'?'?gl=off':part==='axe'&&route==='/'?'?film=0':''));
    assert.ok(res && (res.ok() || (route==='/404' && res.status()===404)),`Cannot open ${route}`);
    await page.evaluate(()=>document.fonts.ready);
    if(mode!=='static') {
      assert.equal(await page.evaluate(()=>matchMedia('(prefers-color-scheme: dark)').matches),theme==='dark');
    }
    if(part==='axe') {
      await scan(page,label);
      if(route==='/talk/') {
        const ids=await page.locator('section.talk-slide').evaluateAll(nodes=>nodes.map(n=>n.id));
        for(const id of ids.slice(1)) {
          await page.goto(`${origin}${route}#${id}`);
          await page.locator(`#${id}`).waitFor();await scan(page,`${label}-${id}`);
        }
      }
    } else if(part==='layout') {
      const actual=await page.evaluate(()=>document.documentElement.scrollWidth);
      assert.ok(actual<=width,`${label}: page width is ${actual}px`);await still(page);
    } else if(mode==='static') await readWithoutScripts(page,route);
    else if(mode==='fallback') await liteMotion(page);
    else if(mode==='still') {
      if(route==='/') await checkFilm(page);
      await still(page);
      if(route==='/') await chooseMotion(page);
    } else if(route==='/talk/') await checkTalk(page);
    else if(route==='/lab/') await checkUpload(page);
    else if(route==='/') {
      await checkFilm(page);
      await liteMotion(page);
      await page.getByRole('button',{name:/pause|stop motion|reduce motion/i}).first().click();
      await still(page);
    }
    assert.deepEqual(errors,[],label);
  } finally {await ctx.close();}
}

async function httpChecks(origin) {
  const absent=await fetch(origin+'/missing-release-check/',{headers:{Accept:'text/html'}});
  assert.equal(absent.status,404);assert.match(await absent.text(),/page not found|404/i);
  for(const route of [...pages.filter(p=>p!=='/404'),'/talk/cats-and-dogs-talk.pdf','/paper/cats-and-dogs-paper.pdf']) {
    const res=await fetch(origin+route);assert.equal(res.status,200,route);
    const h=res.headers;
    assert.equal(h.get('x-frame-options'),'DENY');
    assert.equal(h.get('x-content-type-options'),'nosniff');
    assert.equal(h.get('referrer-policy'),'strict-origin-when-cross-origin');
    assert.match(h.get('strict-transport-security')??'',/max-age=31536000/);
    for(const policy of ['camera=()','microphone=()','geolocation=()','fullscreen=(self)']) {
      assert.ok(h.get('permissions-policy')?.includes(policy));
    }
    const csp=h.get('content-security-policy')??'';
    for(const name of ['default-src','base-uri','object-src','frame-ancestors','form-action','frame-src']) {
      assert.ok(csp.split(';').some(rule=>rule.trim()===`${name} 'none'`),name);
    }
    for(const name of ['connect-src','style-src','font-src']) {
      assert.ok(csp.split(';').some(rule=>rule.trim()===`${name} 'self'`),name);
    }
    assert.match(csp,/(?:^|;\s*)script-src 'self'(?: 'sha256-[\w+/=]+')*(?:;|$)/);
    assert.match(csp,/upgrade-insecure-requests/);
    assert.match(csp,/img-src 'self' blob: data:/);
    assert.deepEqual(h.get('cache-control')?.split(/,\s*/).sort(),['max-age=0','must-revalidate','public']);
    if(route.endsWith('.pdf')) {
      assert.match(h.get('content-type')??'',/^application\/pdf/);
      const doc=await PDFDocument.load(await res.arrayBuffer());
      assert.ok(doc.getPageCount()>0);
      if(route.startsWith('/talk/')) {assert.equal(doc.getPageCount(),16);assert.equal(doc.getAuthor(),'Prashansa Tuladhar');}
    } else {
      const asset=(await res.text()).match(/href="(\/_astro\/[^"]+\.css)"/)?.[1];
      assert.ok(asset,`${route}: missing stylesheet`);
      const css=await fetch(origin+asset,{method:'HEAD'});
      assert.equal(css.status,200);
      assert.deepEqual(css.headers.get('cache-control')?.split(/,\s*/).sort(),['immutable','max-age=31536000','public']);
    }
  }
}
function jobs(part) {
  const result=[];
  for(const route of pages) for(const preset of devices) for(const theme of themes) {
    const modes=part==='scripts'?['static','active','still',...(route==='/'?['fallback']:[])]:['active'];
    for(const mode of modes) for(const width of part==='layout'?widths[preset]:[presets[preset].width]) {
      result.push({route,preset,theme,part,width,mode,label:[part,routeName(route),preset,width,theme,mode].join('-')});
    }
  }
  return result;
}
async function runPages(browser,origin,part) {
  const queue=jobs(part),failures=[];
  async function run() {
    while(queue.length) {
      const job=queue.shift();
      try {await browserCheck(browser,origin,job);}
      catch(error) {failures.push(`${job.label}: ${error.message}`);await report(`failure-${job.label}`,{job,error:error.stack});}
    }
  }
  // Each home page draws two scenes on the CPU. Too many at once starve each other on a small runner.
  const lanes=queue.some(job=>job.route==='/')?2:4;
  await Promise.all(Array.from({length:Math.min(queue.length,lanes)},run));
  if(failures.length) throw Error(failures.join('\n'));
}
async function score(origin,route,preset) {
  const gates={performance:95,accessibility:100,'best-practices':100,seo:100};
  const label=`lighthouse-${routeName(route)}-${preset}`,runs=[];
  try {
    for(let i=0;i<3;i++) {
      const chrome=await launch({chromePath:chromium.executablePath(),chromeFlags:['--headless','--disable-dev-shm-usage','--no-sandbox']});
      try {
        const result=await lighthouse(origin+route,{port:chrome.port,hostname:'127.0.0.1',logLevel:'error',
          onlyCategories:Object.keys(gates),output:'json'},preset==='desktop'?desktop:undefined);
        assert.ok(result?.lhr,'Missing Lighthouse report');runs.push(result.lhr);
        if(result.lhr.runtimeError) throw Error(result.lhr.runtimeError.message);
        assert.equal(new URL(result.lhr.finalDisplayedUrl).pathname,route);
      } finally {await chrome.kill();}
    }
    for(const [category,minimum] of Object.entries(gates)) {
      const scores=runs.map(run=>run.categories[category]?.score);
      assert.ok(scores.every(Number.isFinite),category);
      const median=100*scores.sort((a,b)=>a-b)[1];
      console.log(`${label} ${category} ${median}`);assert.ok(median>=minimum,`${label} ${category}: ${median} < ${minimum}`);
    }
  } catch(error) {await report(label,{error:error.stack,runs});throw error;}
}
for(const part of parts) {
  try {
    if(part==='lighthouse') {
      if(values.route==='/404') throw Error('Choose an indexable route for Lighthouse.');
      await withPreview(async origin=>{
        for(const route of pages.filter(r=>r!=='/404')) for(const preset of devices) await score(origin,route,preset);
      });
    } else {
      await withBrowser(async(origin,browser)=>{
        if(part==='scripts') await httpChecks(origin);
        await runPages(browser,origin,part);
      },part==='scripts'?['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']:[]);
    }
    console.log(`Passed ${part}.`);
  } catch(error) {await report(`failure-${part}`,{flags:values,error:error.stack});throw error;}
}
