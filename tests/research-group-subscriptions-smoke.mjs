import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {_electron as electron} from 'playwright';

const require = createRequire(import.meta.url);
const {groupHost} = require('./research-group-host.cjs');
const root = fileURLToPath(new URL('..',import.meta.url));
const temp = await fs.mkdtemp(path.join(os.tmpdir(),'mekir-group-ui-'));
const host = await groupHost();
const env = {...process.env,MEKI_TEST:'1',MEKI_USER_DATA:path.join(temp,'profile'),MEKIR_LOCAL_STATE:path.join(temp,'state'),
  MEKI_TEST_RESEARCH_PARENT:temp,MEKI_TEST_DISCARD:'discard'};
delete env.ELECTRON_RUN_AS_NODE;
let app, page;
const results = [], errors = [];
const catalogOnly = () => assert.ok(host.calls.length > 0 && host.calls.every(p => p === '/_mekir/accounts/member.json'),host.calls.join(', '));
try {
  app = await electron.launch({executablePath:process.env.MEKI_EXECUTABLE || require('electron'),args:process.env.MEKI_EXECUTABLE ? [] : [root],env});
  // Windows runners can exercise the native vault. Other hosts may require an interactive keychain.
  if (process.platform !== 'win32') {
    await app.evaluate(({safeStorage}) => {
      safeStorage.isAsyncEncryptionAvailable = async () => true;
      safeStorage.encryptStringAsync = async text => Buffer.from(text);
      safeStorage.decryptStringAsync = async bytes => ({result:bytes.toString()});
    });
  }
  page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  await app.evaluate(({BrowserWindow}) => {
    const window = BrowserWindow.getAllWindows()[0];
    window.show();
    window.focus();
  });
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.locator('#shell[data-ready=true]').waitFor();
  const dialog = page.locator('#research-subscription-groups');
  const chooser = page.locator('#research-project-picker');
  const output = path.join(root,'test-results');
  await fs.mkdir(output,{recursive:true});
  const folder = await fs.mkdtemp(path.join(output,'group-subscriptions-'));
  const picker = async () => {
    await page.locator('.research-project-switch').click();
    await page.locator('#research-project-picker[open]').waitFor();
  };
  const library = async () => { await picker(); await page.locator('[data-subscription-groups]').click(); };
  const capture = file => page.screenshot({path:path.join(folder,file)});
  const row = id => dialog.locator(`[data-group-project="${id}"]`);
  const group = id => dialog.locator(`[data-group-choice="${id}"]`).click();
  const focused = async selector => {
    try { await page.waitForFunction(s => document.activeElement?.matches(s),selector); }
    catch (cause) {
      const state = await page.evaluate(() => ({
        focus: [document.activeElement?.tagName,document.activeElement?.id,document.activeElement?.className],
        dialogs: [...document.querySelectorAll('dialog[open]')].map(d => [d.id,d.dataset.page])
      }));
      throw new Error(`Expected focus at ${selector}: ${JSON.stringify(state)}`,{cause});
    }
  };
  const resize = (width,height) => app.evaluate(({BrowserWindow},[w,h]) => BrowserWindow.getAllWindows()[0].setContentSize(w,h),[width,height]);
  await picker();
  await capture('project-picker.png');
  await chooser.locator('[data-action=research-open-project]').click();
  await page.waitForFunction(() => !document.body.classList.contains('is-busy'));
  assert.ok(await chooser.isVisible(), 'canceling the folder chooser stays in the picker');
  await chooser.locator('[data-remote-subscribe]').click();
  await chooser.locator('[name=url]').waitFor();
  await page.keyboard.press('Escape'); await focused('[data-remote-subscribe]');
  await chooser.locator('[data-subscription-groups]').click();
  await dialog.locator('[name=url]').waitFor();
  await dialog.getByRole('button',{name:'返回科研项目'}).click();
  await focused('[data-subscription-groups]');
  await chooser.locator('[data-subscription-groups]').click();
  await dialog.locator('[name=url]').waitFor();
  await dialog.locator('[data-groups-close]').click();
  await chooser.waitFor({state:'hidden'}); await focused('.research-project-switch');
  results.push('Subscription entry points share one modal, Back returns to the originating action and Close restores the workspace');
  await library();
  const fullCatalog = host.state.catalog;
  host.state.catalog = {...fullCatalog, groups:[{id:'empty',title:'新建的订阅组',projects:[]}], projects:[]};
  await dialog.locator('[name=url]').fill(host.url.replace('http:', 'https:'));
  await dialog.locator('[name=username]').fill('member');
  await dialog.locator('[name=password]').fill('test-only');
  await dialog.locator('[type=submit]').click();
  const status = dialog.locator('[role=status]');
  await status.filter({hasText:'HTTPS 握手失败'}).waitFor();
  assert.doesNotMatch(await status.textContent(), /fetch failed|Error invoking|test-only/);
  await dialog.locator('[name=url]').fill(host.url);
  await dialog.locator('[type=submit]').click();
  await dialog.getByText('当前订阅组还没有可供拉取的项目。',{exact:true}).waitFor();
  await group('empty');
  assert.ok(await dialog.locator('[data-pull]').isDisabled());
  catalogOnly();
  results.push('A connection error shows the TLS cause; an empty group signs in without downloading any projects');
  host.state.catalog = fullCatalog;
  await dialog.locator('[data-refresh-list]').click();
  await row('forest').waitFor();
  assert.equal(await dialog.locator('[data-group-project]').count(),2);
  assert.ok(await dialog.locator('[data-pull]').isDisabled());
  catalogOnly();
  results.push('Signing in lists projects from both groups without downloading project data');
  await group('graphics');
  assert.ok(!await dialog.locator('[data-group]').isVisible(), 'desktop shows the group list once');
  assert.equal(await dialog.locator('[data-group-project]').count(),1);
  await row('forest').getByRole('checkbox').check();
  await group('render');
  assert.ok(await row('forest').getByRole('checkbox').isChecked());
  assert.ok(!await row('trail').getByRole('checkbox').isChecked());
  await dialog.locator('[data-account-add]').click();
  await dialog.locator('[name=url]').waitFor();
  await page.keyboard.press('Escape'); await focused('[data-account-add]');
  assert.ok(await row('forest').getByRole('checkbox').isChecked());
  assert.equal(await dialog.locator('[data-group-choice][aria-current]').getAttribute('data-group-choice'),'render');
  await dialog.locator('[data-pull]').click();
  await row('forest').locator('[data-open-copy]').waitFor();
  assert.equal(host.calls.filter(p => p.includes('/snapshots/')).length,1);
  assert.equal(host.calls.filter(p => p.includes('/media/')).length,1);
  assert.ok(!host.calls.some(p => p.startsWith('/camera/')));
  results.push('Only the selected project downloads a snapshot and thumbnails, across group filters');
  await dialog.locator('[data-account-edit]').click();
  await dialog.locator('[name=url]').waitFor(); await dialog.locator('[data-groups-back]').click();
  await focused('[data-account-edit]');
  await capture('subscriptions-wide.png');
  host.calls.length=0;
  await row('forest').locator('[data-open-copy]').click();
  await page.getByRole('heading',{name:'森林树冠',exact:true}).waitFor();
  await page.locator('[data-subscription-status]').filter({hasText:'按需更新'}).waitFor();
  catalogOnly();
  assert.equal(await page.locator('[data-research-new]').count(),0);
  host.calls.length=0;
  await page.locator('#research-workspace [data-action=refresh]').click();
  await page.locator('[data-subscription-status]').filter({hasText:'已同步'}).waitFor();
  assert.deepEqual(host.calls,['/_mekir/accounts/member.json','/trees/latest.json']);
  results.push('The installed read-only timeline opens the local copy and refreshes only the current project');
  await page.getByRole('button',{name:'返回订阅组'}).click();
  await row('forest').locator('[data-open-copy]').waitFor();
  assert.equal(await dialog.locator('[data-group-choice][aria-current]').getAttribute('data-group-choice'),'render');
  await page.keyboard.press('Escape'); await chooser.waitFor({state:'hidden'});
  await focused('[data-research-return-groups]');
  await page.getByRole('heading',{name:'森林树冠',exact:true}).waitFor();
  await picker();
  await chooser.locator('[data-subscription]').waitFor();
  await page.locator('[data-subscription-groups]').click();
  await dialog.locator('[role=status]').filter({hasText:/^$/}).waitFor({state:'attached'});
  await row('forest').locator('[data-copy-settings]').click();
  await page.keyboard.press('Escape'); await focused('[data-copy-settings]');
  assert.ok(!await row('forest').locator('[data-remove-copy]').isVisible());
  await row('forest').locator('[data-copy-settings]').click();
  await row('forest').locator('[data-remove-copy]').click();
  await row('forest').getByText('仅云端').waitFor();
  await page.locator('#research-workspace [data-subscription-status]').waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(() => window.meki.previewSubscriptions()),[]);
  assert.equal((await page.evaluate(() => window.meki.previewAccounts()))[0].catalog.groups.length,2);
  assert.equal(await page.evaluate(() => localStorage.getItem('mekir.lastSubscription')),null);
  await dialog.locator('[data-account-edit]').click();
  await dialog.locator('[name=url]').waitFor();
  await dialog.locator('[data-groups-close]').click();
  await chooser.waitFor({state:'hidden'}); await focused('.research-project-switch');
  await library();
  await row('trail').waitFor();
  results.push('Removing a local copy preserves the account and both group memberships');
  const extra = Array.from({length:32},(_,i) => ({id:'study-'+i,title:'林间步道机位与树冠计时对照 '+i,directory:'study-'+i}));
  const teams = Array.from({length:16},(_,i) => ({id:'team-'+i,title:'渲染评测 '+i,projects:['forest']}));
  host.state.catalog = {...fullCatalog, projects:[...fullCatalog.projects,...extra], groups:[
    ...fullCatalog.groups,...teams,{id:'long',title:'多机位树冠可视化与性能联合研究',projects:extra.map(p=>p.id)}]};
  await dialog.locator('[data-refresh-list]').click(); await group('long');
  await row('study-27').getByRole('checkbox').check();
  const list = dialog.locator('.groups-project-scroll');
  const scroll = await list.evaluate(el=>el.scrollTop);
  const nav = dialog.locator('.groups-nav'), groupScroll = await nav.evaluate(el=>el.scrollTop);
  assert.ok(scroll > 0);
  assert.ok(groupScroll > 0);
  await dialog.locator('[data-account-edit]').click(); await dialog.locator('[name=url]').waitFor();
  await page.keyboard.press('Escape'); await focused('[data-account-edit]');
  assert.equal(await list.evaluate(el=>el.scrollTop),scroll);
  assert.equal(await nav.evaluate(el=>el.scrollTop),groupScroll);
  assert.ok(await row('study-27').getByRole('checkbox').isChecked());
  await resize(500,450);
  await dialog.locator('[data-group]').waitFor();
  assert.ok(!await dialog.locator('.groups-nav').isVisible());
  await dialog.locator('[data-group]').click();
  await dialog.locator('select:open').waitFor();
  await page.keyboard.press('Escape');
  await dialog.locator('select:open').waitFor({state:'hidden'});
  assert.ok(await list.isVisible(), 'closing the group menu keeps the catalog open');
  await dialog.locator('[data-group]').selectOption('render');
  assert.equal(await dialog.locator('[data-selection]').textContent(),'已选 1 个项目（其他组 1 个）');
  assert.equal(await row('forest').count(),1);
  assert.ok(await chooser.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= innerHeight));
  for (const selector of ['[data-groups-back]','[data-groups-close]','[data-pull]']) {
    assert.ok(await dialog.locator(selector).evaluate(el => {
      const r=el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }), selector);
  }
  await capture('subscriptions-compact.png');
  await resize(480,420);
  await page.evaluate(() => document.documentElement.style.setProperty('--ui-scale','1.4'));
  assert.ok(await chooser.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().bottom <= innerHeight));
  assert.ok(await dialog.locator('[data-pull]').evaluate(el => {
    const r=el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }), 'pull stays reachable with larger text at the minimum window size');
  let entered, resume;
  const pending = new Promise(resolve => { entered = resolve; });
  const release = new Promise(resolve => { resume = resolve; });
  host.state.beforeCatalog = () => { entered(); return release; };
  await dialog.locator('[data-refresh-list]').click();
  await pending;
  await dialog.locator('[data-account-add]').click();
  await dialog.locator('[name=username]').fill('unfinished');
  resume(); delete host.state.beforeCatalog;
  const savedAccount = (await page.evaluate(() => window.meki.previewAccounts()))[0];
  await page.evaluate(id => window.meki.previewAccountRefresh(id),savedAccount.id);
  assert.equal(await dialog.locator('[name=username]').inputValue(),'unfinished');
  await page.keyboard.press('Escape'); await focused('[data-account-add]');
  await page.keyboard.press('Escape'); await focused('[data-subscription-groups]');
  await page.keyboard.press('Escape'); await focused('.research-project-switch');
  assert.equal(await page.locator('dialog[open]').count(),0);
  results.push('A long catalog keeps its scroll and selection on return, with reachable navigation and download controls at compact width');
  assert.deepEqual(errors,[]);
  await fs.writeFile(path.join(folder,'results.json'),JSON.stringify({results,errors},null,2) + '\n');
  console.log('Group browser, responsive layout and return paths passed:',folder);
} catch (error) {
  console.error('Requests:',host.calls,'status:',await page?.locator('dialog[open] [role=status]').allTextContents().catch(() => []),'renderer:',errors);
  throw error;
} finally {
  if (app) { await app.evaluate(({app}) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}); }
  await host.close(); await fs.rm(temp,{recursive:true,force:true});
}
