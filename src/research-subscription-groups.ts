import { ht, t } from '../electron/i18n.mjs';
import type { PreviewAccount, PreviewConnection } from '../shared/research-preview';
import { escapeResearch as esc } from './research-tools';
import { icon } from './icons';
import './research-subscription-groups.css';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
  .replace(/^(?:Error: )?Error invoking remote method '[^']+': /, '').replace(/^(?:Error|TypeError): /, '');

export class SubscriptionGroups {
  readonly element = document.createElement('section');
  private accounts: PreviewAccount[] = [];
  private account?: PreviewAccount;
  private parentBack?: () => void;
  private returnToCatalog = false;
  private group = '';
  private checked = new Set<string>();
  private expanded = '';
  private projectScroll = 0;
  private groupScroll = 0;
  private listFocus = '';
  private session = 0;

  constructor(private dialog: HTMLDialogElement, private openProject: (c: PreviewConnection) => Promise<void>,
    private copiesRemoved: (ids: string[]) => Promise<void>) {
    this.element.id = 'research-subscription-groups';
    this.element.hidden = true;
    this.element.addEventListener('click', event => {
      const button = (event.target as Element).closest('button');
      if (button?.hasAttribute('data-groups-close')) { this.leave(); this.dialog.close(); }
      if (button?.hasAttribute('data-groups-back')) this.back();
    });
  }

  async show(accountId?: string, parentBack?: () => void) {
    const seq = ++this.session;
    this.parentBack = parentBack;
    this.returnToCatalog = false;
    this.element.dataset.view = 'loading';
    this.element.innerHTML = `${this.header(t("订阅组"))}<p class="groups-status" role="status">${ht("正在读取项目清单…")}</p>`;
    this.focusTitle();
    try {
      const accounts = await window.meki.previewAccounts();
      if (!this.active(seq)) return;
      this.accounts = accounts;
      this.select(accounts.find(a => a.id === (accountId ?? this.account?.id)) ?? accounts[0]);
      if (this.account) { this.render(); void this.refresh(); }
      else this.loginForm();
    } catch (error) { if (this.active(seq)) this.status(errorText(error)); }
  }

  private active(seq: number) { return this.session === seq && this.dialog.open && !this.element.hidden; }

  private select(account?: PreviewAccount) {
    if (account?.id !== this.account?.id) {
      this.checked.clear();
      this.group = this.expanded = this.listFocus = '';
      this.projectScroll = this.groupScroll = 0;
    }
    this.account = account;
  }

  leave() {
    this.rememberList();
    this.session++;
    delete this.element.dataset.view;
    this.element.replaceChildren();
    this.parentBack = undefined;
    this.returnToCatalog = false;
  }

  back(escape = false) {
    if (escape && this.element.dataset.view === 'catalog' && this.expanded) {
      const toggle = this.element.querySelector<HTMLButtonElement>('[data-copy-settings][aria-expanded=true]');
      if (toggle) { this.toggleCopy(toggle); toggle.focus({preventScroll:true}); return; }
    }
    if (this.returnToCatalog && this.account) {
      const seq = ++this.session;
      this.returnToCatalog = false;
      this.render();
      // A pull or account change may have finished while the form was open.
      void this.reload(this.account.id, seq).catch(error => { if (this.active(seq)) this.status(errorText(error)); });
    } else if (this.parentBack) this.parentBack();
    else { this.leave(); this.dialog.close(); }
  }

  private header(title: string) {
    const back = this.returnToCatalog ? t("返回订阅组") : this.parentBack ? t("返回科研项目") : '';
    return `<header class="picker-heading">${back ? `<button type="button" class="icon-button picker-back" data-groups-back aria-label="${esc(back)}" title="${esc(back)}">${icon('back',18)}</button>` : ''}
      <h2 id="subscription-groups-title" tabindex="-1">${esc(title)}</h2>
      <button type="button" class="icon-button" data-groups-close aria-label="${ht("关闭")}" title="${ht("关闭")}">${icon('close',17)}</button></header>`;
  }

  private focusTitle() { this.element.querySelector<HTMLElement>('h2')?.focus({preventScroll:true}); }

  private rememberList() {
    if (!this.dialog.open || this.element.hidden || this.element.dataset.view !== 'catalog') return;
    this.projectScroll = this.element.querySelector('.groups-project-scroll')!.scrollTop;
    this.groupScroll = this.element.querySelector('.groups-nav')!.scrollTop;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && this.element.contains(focused) && focused.dataset.focus) this.listFocus = focused.dataset.focus;
  }

  private loginForm(edit?: PreviewAccount) {
    this.rememberList();
    const seq = ++this.session;
    this.returnToCatalog = !!this.account;
    this.element.dataset.view = 'account';
    const title = edit ? t("账号设置") : this.account ? t("添加账号") : t("登录订阅账号");
    this.element.innerHTML = `${this.header(title)}<form class="groups-login">
      <div class="picker-form-body"><p class="groups-hint">${ht("登录后可浏览已加入的订阅组，勾选项目后才会下载快照。")}</p>
      <label>${ht("订阅服务器地址")}<input type="text" inputmode="url" autocomplete="url" name="url" required placeholder="100.70.1.8:9443" value="${esc(edit?.url || '')}"></label>
      <div class="remote-login"><label>${ht("用户名")}<input name="username" autocomplete="username" required ${edit ? 'readonly' : ''} value="${esc(edit?.username || '')}"></label>
      <label>${ht("密码")}<input name="password" type="password" autocomplete="current-password" ${edit ? 'placeholder="' + ht("沿用已保存的密码") + '"' : 'required'}></label></div>
      <div class="groups-saved" hidden></div>
      ${edit ? `<button type="button" class="text-button groups-logout" data-logout>${ht("退出账号并移除本机副本")}</button>` : ''}
      </div><footer class="picker-footer"><p class="groups-status" role="status" aria-live="polite"></p>
        <button type="submit" class="primary-button">${edit ? ht("保存连接") : ht("连接订阅组")}</button></footer></form>`;
    const form = this.element.querySelector('form')!;
    form.querySelector<HTMLInputElement>('[name=url]')!.focus({preventScroll:true});
    if (!edit) void window.meki.previewSubscriptions().then(copies => {
      if (!this.active(seq)) return;
      const saved = copies.filter(c => c.username && !c.accountId);
      if (!saved.length) return;
      const holder = form.querySelector<HTMLElement>('.groups-saved')!;
      holder.hidden = false;
      holder.innerHTML = `<span>${ht("使用本机已保存的项目账号")}</span>` + saved.map(c =>
        `<button type="button" class="secondary-button" data-upgrade="${esc(c.id)}">${esc(c.username)} · ${esc(c.title)}</button>`).join('');
    }).catch(error => { if (this.active(seq)) this.status(errorText(error)); });
    const connect = (action: () => Promise<PreviewAccount>) => this.work(async () => {
      const account = await action();
      const accounts = await window.meki.previewAccounts();
      if (!this.active(seq)) return;
      this.accounts = accounts;
      this.select(account);
      this.returnToCatalog = false;
      this.session++;
      this.render();
    }, t("正在读取项目清单…"));
    form.onsubmit = event => {
      event.preventDefault();
      const data = new FormData(form);
      void connect(() => window.meki.previewAccountLogin({url:String(data.get('url')).trim(),
        username:String(data.get('username')).trim(), password:String(data.get('password') || '') || undefined},edit?.id));
    };
    form.onclick = event => {
      const button = (event.target as Element).closest('button');
      if (button?.dataset.upgrade) void connect(() => window.meki.previewAccountUpgrade(button.dataset.upgrade!));
      if (button?.hasAttribute('data-logout') && edit) void this.work(async () => {
        await window.meki.previewAccountLogout(edit.id);
        await this.copiesRemoved(edit.selected.map(copy => copy.id));
        if (this.active(seq)) await this.show(undefined, this.parentBack);
      });
    };
  }

  private status(message: string) {
    const el = this.element.querySelector('[role=status]');
    if (el) el.textContent = message;
  }

  private async work(action: () => Promise<void>, busy = '') {
    const seq = this.session;
    const controls = [...this.element.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input:enabled,select:enabled,button:enabled:not([data-groups-close],[data-groups-back])')];
    controls.forEach(el => el.disabled = true);
    this.status(busy);
    try { await action(); }
    catch (error) { if (this.active(seq)) this.status(errorText(error)); }
    finally { controls.forEach(el => el.disabled = false); }
  }

  private async refresh() {
    const id = this.account?.id;
    if (!id) return;
    const seq = ++this.session;
    this.status(t("正在读取项目清单…"));
    let message = '';
    try { await window.meki.previewAccountRefresh(id); } catch (error) { message = errorText(error); }
    if (!this.active(seq)) return;
    try { await this.reload(id, seq, message); } catch (error) { if (this.active(seq)) this.status(errorText(error)); }
  }

  private async reload(id: string, seq: number, message = '') {
    const accounts = await window.meki.previewAccounts();
    if (!this.active(seq)) return;
    const account = accounts.find(a => a.id === id);
    if (!account) { await this.show(undefined, this.parentBack); return; }
    this.rememberList();
    this.accounts = accounts;
    this.account = account;
    this.render(message);
  }

  private render(message = '') {
    const account = this.account!;
    const { catalog, selected } = account;
    const group = catalog.groups.find(g => g.id === this.group);
    if (!group) this.group = '';
    const members = group && new Set(group.projects);
    const memberships = new Map(catalog.projects.map(p => [p.id, [] as string[]]));
    for (const g of catalog.groups) for (const id of g.projects) memberships.get(id)?.push(g.title);
    for (const id of this.checked) if (!memberships.has(id)) this.checked.delete(id);
    const local = new Map(selected.map(s => [s.projectId,s]));
    const filters = [{id:'', title:t("全部订阅组"), count:catalog.projects.length},
      ...catalog.groups.map(g => ({id:g.id, title:g.title, count:g.projects.length}))];
    this.dialog.style.setProperty('--catalog-rows', String(Math.min(7, Math.max(3, catalog.projects.length, filters.length))));
    const rows = catalog.projects.filter(p => !members || members.has(p.id)).map(p => {
      const copy = local.get(p.id);
      const open = copy?.id === this.expanded;
      const groupNames = !group && esc(memberships.get(p.id)!.join(' · '));
      return `<li data-group-project="${esc(p.id)}"><div class="group-project-row"><label class="group-project-name">
        <input type="checkbox" value="${esc(p.id)}" data-focus="project-${esc(p.id)}" ${this.checked.has(p.id) ? 'checked' : ''}><span><strong>${esc(p.title)}</strong>
        ${groupNames ? `<small title="${groupNames}">${groupNames}</small>` : ''}</span></label>
        <div class="group-project-actions"><small data-local="${!!copy}">${copy ? ht("已拉取") : ht("仅云端")}</small>
        ${copy ? `<button type="button" class="secondary-button" data-focus="open-${esc(copy.id)}" data-open-copy="${esc(copy.id)}">${ht("打开")}</button>
        <button type="button" class="icon-button" data-focus="options-${esc(copy.id)}" data-copy-settings="${esc(copy.id)}" aria-expanded="${open}" aria-controls="copy-options-${esc(copy.id)}" aria-label="${ht("本机副本设置")}" title="${ht("本机副本设置")}">${icon('sliders',15)}</button>` : ''}</div></div>
        ${copy ? `<div class="group-copy-options" id="copy-options-${esc(copy.id)}" ${open ? '' : 'hidden'}>
          <label><input type="checkbox" data-focus="auto-${esc(copy.id)}" data-auto="${esc(copy.id)}" ${copy.auto ? 'checked' : ''}>${ht("阅读时自动更新")}</label>
          <button type="button" class="text-button" data-remove-copy="${esc(copy.id)}">${ht("移除本机副本")}</button></div>` : ''}</li>`;
    }).join('');
    this.element.dataset.view = 'catalog';
    this.element.innerHTML = `${this.header(t("订阅组"))}<div class="groups-account">${icon('people',18)}
      ${this.accounts.length > 1 ? `<select aria-label="${ht("订阅账号")}" data-focus="account" data-account>${this.accounts.map(a => `<option value="${esc(a.id)}" ${a.id === account.id ? 'selected' : ''}>${esc(a.catalog.library.title)} · ${esc(a.username)}</option>`).join('')}</select>`
        : `<span class="groups-account-name"><strong>${esc(catalog.library.title)}</strong><span>${esc(account.username)}</span></span>`}
      <div class="groups-account-actions"><button type="button" class="text-button" data-focus="edit" data-account-edit>${ht("账号设置")}</button>
      <button type="button" class="text-button" data-focus="add" data-account-add>${ht("添加账号")}</button></div></div>
      <div class="groups-browser"><nav class="groups-nav" aria-label="${ht("订阅组")}">${filters.map(f => `<button type="button" data-group-choice="${esc(f.id)}" data-focus="group-${esc(f.id)}" ${this.group === f.id ? 'aria-current="true"' : ''}>
      <span>${esc(f.title)}</span><small>${f.count}</small></button>`).join('')}</nav>
      <section class="groups-projects" aria-label="${ht("项目")}"><div class="groups-project-heading">
      <h3>${esc(group?.title ?? t("全部项目"))}</h3>
      <div class="groups-compact-filter"><select data-group data-focus="filter" aria-label="${ht("订阅组")}">${filters.map(f => `<option value="${esc(f.id)}" ${f.id === this.group ? 'selected' : ''}>${esc(f.title)} (${f.count})</option>`).join('')}</select></div>
      <button type="button" class="icon-button" data-focus="refresh" data-refresh-list title="${ht("刷新清单")}" aria-label="${ht("刷新清单")}">${icon('refresh',16)}</button></div>
      <div class="groups-project-scroll">${rows ? `<ul class="group-project-list">${rows}</ul>` : `<p class="groups-empty">${account.needsLogin ? ht("请重新登录订阅账号。") : ht("当前订阅组还没有可供拉取的项目。")}</p>`}</div></section></div>
      <footer class="picker-footer"><div><p class="groups-status" role="status" aria-live="polite">${esc(message)}</p>
      <small data-selection aria-live="polite"></small></div><button type="button" class="primary-button" data-focus="pull" data-pull>${ht("拉取所选项目")}</button></footer>`;
    this.selection();
    const projects = this.element.querySelector<HTMLElement>('.groups-project-scroll')!;
    const nav = this.element.querySelector<HTMLElement>('.groups-nav')!;
    nav.scrollTop = this.groupScroll;
    projects.scrollTop = this.projectScroll;
    const focus = this.element.querySelector<HTMLElement>(`[data-focus="${CSS.escape(this.listFocus)}"]`);
    if (focus?.checkVisibility() && !focus.matches(':disabled')) focus.focus({preventScroll:true});
    else this.focusTitle();
    const filter = (id: string) => {
      this.rememberList();
      this.group = id; this.projectScroll = 0; this.expanded = '';
      this.render();
    };
    nav.onclick = event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('[data-group-choice]');
      if (button) filter(button.dataset.groupChoice!);
    };
    this.element.querySelector<HTMLSelectElement>('[data-group]')!.onchange = event => filter((event.target as HTMLSelectElement).value);
    const accountField = this.element.querySelector<HTMLSelectElement>('[data-account]');
    if (accountField) accountField.onchange = () => {
      this.select(this.accounts.find(a => a.id === accountField.value));
      this.listFocus = 'account'; this.render(); void this.refresh();
    };
    this.element.querySelector<HTMLButtonElement>('[data-refresh-list]')!.onclick = () => { void this.refresh(); };
    this.element.querySelector<HTMLButtonElement>('[data-account-edit]')!.onclick = () => this.loginForm(account);
    this.element.querySelector<HTMLButtonElement>('[data-account-add]')!.onclick = () => this.loginForm();
    projects.onchange = event => {
      const check = event.target;
      if (!(check instanceof HTMLInputElement)) return;
      if (check.dataset.auto) {
        const seq = ++this.session;
        this.rememberList();
        void this.work(async () => {
          try { await window.meki.previewAccountAuto(check.dataset.auto!,check.checked); }
          finally { await this.reload(account.id,seq); }
        });
      } else {
        if (check.checked) this.checked.add(check.value); else this.checked.delete(check.value);
        this.selection();
      }
    };
    projects.onclick = event => {
      const button = (event.target as Element).closest('button');
      if (!button) return;
      if (button.hasAttribute('data-copy-settings')) { this.toggleCopy(button); return; }
      this.rememberList();
      const seq = ++this.session;
      void this.work(async () => {
        if (button.dataset.openCopy) {
          const reader = (await window.meki.previewSubscriptions()).find(c => c.id === button.dataset.openCopy);
          if (!this.active(seq)) return;
          if (reader) { await this.openProject(reader); if (this.active(seq)) this.dialog.close(); }
          else await this.reload(account.id,seq);
        } else if (button.dataset.removeCopy) {
          await window.meki.previewUnsubscribe(button.dataset.removeCopy);
          await this.copiesRemoved([button.dataset.removeCopy]);
          await this.reload(account.id,seq);
        }
      });
    };
    this.element.querySelector<HTMLButtonElement>('[data-pull]')!.onclick = () => {
      const seq = ++this.session;
      const ids = [...this.checked];
      this.rememberList();
      void this.work(async () => {
        let result = '';
        try {
          const {pulled,errors} = await window.meki.previewAccountPull(account.id,ids);
          if (!this.active(seq)) return;
          pulled.forEach(p => this.checked.delete(p));
          result = [t("已拉取 {0} 个项目",pulled.length),...errors.map(e => (catalog.projects.find(p => p.id === e.projectId)?.title || e.projectId) + ' · ' + e.message)].join('\n');
        } catch (error) { result = errorText(error); }
        await this.reload(account.id,seq,result);
      },t("正在拉取所选项目…"));
    };
  }

  private selection() {
    const count = this.checked.size;
    const visible = this.element.querySelectorAll('.group-project-name input:checked').length;
    this.element.querySelector<HTMLButtonElement>('[data-pull]')!.disabled = !count;
    const selection = this.element.querySelector('[data-selection]')!;
    selection.toggleAttribute('data-empty', !count);
    selection.textContent = visible < count ? t("已选 {0} 个项目（其他组 {1} 个）",count,count-visible)
      : count ? t("已选 {0} 个项目",count) : t("勾选项目以拉取快照。");
  }

  private toggleCopy(button: HTMLButtonElement) {
    const id = button.dataset.copySettings!;
    this.expanded = this.expanded === id ? '' : id;
    for (const toggle of this.element.querySelectorAll<HTMLButtonElement>('[data-copy-settings]')) {
      const open = toggle.dataset.copySettings === this.expanded;
      toggle.setAttribute('aria-expanded', String(open));
      toggle.closest('li')!.querySelector<HTMLElement>('.group-copy-options')!.hidden = !open;
    }
  }
}
