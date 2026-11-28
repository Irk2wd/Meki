import { ht } from '../electron/i18n.mjs';
import type { PreviewConnection } from '../shared/research-preview';
import { icon } from './icons';
import { escapeResearch as esc } from './research-tools';
import { SubscriptionGroups } from './research-subscription-groups';
import type { RemotePreviewUI } from './research-remote-preview';

interface PickerActions {
  current: () => { root?: string; subscription?: string };
  openLocal: (path: string) => Promise<void>;
  openCopy: (copy: PreviewConnection, fromGroups: boolean) => Promise<void>;
  removed: (ids: string[]) => Promise<void>;
  notify: (error: unknown) => void;
  blocked: () => boolean;
}

export class ResearchProjectPicker {
  private dialog = document.createElement('dialog');
  private choices = document.createElement('section');
  private address = document.createElement('section');
  private groups: SubscriptionGroups;
  private opener: HTMLElement | null = null;
  private request = 0;

  constructor(private remote: RemotePreviewUI, private actions: PickerActions) {
    this.dialog.id = 'research-project-picker';
    this.choices.className = 'picker-choices';
    this.address.className = 'picker-address';
    this.groups = new SubscriptionGroups(this.dialog, copy => this.actions.openCopy(copy, true), actions.removed);
    this.dialog.append(this.choices, this.groups.element, this.address);
    document.body.append(this.dialog);
    this.dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || this.dialog.querySelector('select:open')) return;
      // Repeated native dialog cancel requests can become non-cancelable between user activations.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) this.back();
    });
    this.dialog.addEventListener('cancel', event => { event.preventDefault(); this.back(); });
    this.dialog.addEventListener('close', () => {
      if (this.dialog.open) return;
      this.groups.leave();
      this.address.replaceChildren();
      this.request++;
      if (this.opener && !this.opener.isConnected && document.activeElement === document.body) {
        const source = this.opener.matches('[data-research-return-groups]') ? '[data-research-return-groups]'
          : this.opener.matches('[data-subscription-settings]') ? '[data-subscription-settings]' : '.research-project-switch';
        document.querySelector<HTMLElement>(source)?.focus({preventScroll:true});
      }
      this.opener = null;
    });
    this.choices.addEventListener('click', event => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button');
      if (!button) return;
      if (button.matches('[data-picker-close]')) { this.close(); return; }
      if (button.matches('[data-subscription-groups]')) { this.showGroups(undefined, true); return; }
      if (button.matches('[data-remote-subscribe]')) {
        this.page(this.address, 'research-remote-settings-title-picker');
        this.remote.subscribe(undefined, { host: this.address, close: () => this.close(), back: () => this.returnToChoices('[data-remote-subscribe]') });
        return;
      }
      if (this.actions.blocked()) return;
      if (button.dataset.researchProject) {
        void this.actions.openLocal(button.dataset.researchProject).catch(this.actions.notify);
      } else if (button.dataset.subscription) {
        const request = this.request;
        void window.meki.previewSubscriptions().then(list => {
          if (request !== this.request || !this.dialog.open) return;
          const copy = list.find(c => c.id === button.dataset.subscription);
          if (copy) { this.close(); return this.actions.openCopy(copy, false); }
          return this.loadChoices();
        }).catch(this.actions.notify);
      }
    });
  }

  private page(section: HTMLElement, title: string) {
    this.request++;
    if (!this.groups.element.hidden && section !== this.groups.element) this.groups.leave();
    if (section !== this.address) this.address.replaceChildren();
    for (const panel of [this.choices, this.groups.element, this.address]) panel.hidden = panel !== section;
    this.dialog.dataset.page = section === this.choices ? 'projects' : section === this.address ? 'address' : 'groups';
    this.dialog.setAttribute('aria-labelledby', title);
    if (!this.dialog.open) {
      this.opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.dialog.showModal();
    }
  }

  async show() {
    if (this.dialog.open) return;
    this.choices.innerHTML = `<header class="picker-heading"><h2 id="research-picker-title" tabindex="-1">${ht("科研项目")}</h2>
      <button type="button" class="icon-button" data-picker-close aria-label="${ht("关闭")}" title="${ht("关闭")}">${icon('close', 17)}</button></header>
      <div class="picker-choice-body"><section class="picker-section">
        <div class="picker-section-title"><h3>${ht("本机项目")}</h3><button type="button" class="text-button" data-action="research-demo">${ht("创建示例项目")}</button></div>
        <button type="button" class="picker-route" data-action="research-open-project">${icon('folder', 18)}<span>${ht("打开科研项目")}</span>${icon('chevron', 15)}</button>
        <ul class="research-project-list" data-local-list></ul>
      </section><section class="picker-section">
        <div class="picker-section-title"><h3>${ht("远程订阅")}</h3><button type="button" class="text-button" data-remote-subscribe>${ht("按项目地址订阅")}</button></div>
        <button type="button" class="picker-route" data-subscription-groups>${icon('people', 18)}<span>${ht("订阅组")}</span>${icon('chevron', 15)}</button>
        <ul class="research-project-list" data-copy-list></ul>
      </section></div>`;
    this.page(this.choices,'research-picker-title');
    this.choices.querySelector<HTMLElement>('h2')!.focus({preventScroll:true});
    await this.loadChoices();
  }

  private returnToChoices(selector: string) {
    this.page(this.choices,'research-picker-title');
    this.choices.querySelector<HTMLButtonElement>(selector)?.focus({preventScroll:true});
    void this.loadChoices().catch(this.actions.notify);
  }

  private async loadChoices() {
    const request = this.request;
    const [projects, copies] = await Promise.all([window.meki.listResearchProjects(), window.meki.previewSubscriptions()]);
    if (request !== this.request || !this.dialog.open || this.choices.hidden) return;
    const current = this.actions.current();
    this.choices.querySelector('[data-local-list]')!.innerHTML = projects.map(p => `<li><button type="button" data-research-project="${esc(p.root)}"${!current.subscription && p.root === current.root ? ' aria-current="true"' : ''}>
      ${icon('folder', 16)}<span><strong>${esc(p.title)}</strong><small>${esc(p.root)}</small></span></button></li>`).join('');
    this.choices.querySelector('[data-copy-list]')!.innerHTML = copies.map(c => `<li><button type="button" data-subscription="${esc(c.id)}"${c.id === current.subscription ? ' aria-current="true"' : ''}>
      ${icon('link', 16)}<span><strong>${esc(c.title)}</strong><small>${ht("远程订阅 · 只读")} · ${esc(c.url)}</small></span></button></li>`).join('');
  }

  showGroups(accountId?: string, fromChoices = false) {
    this.page(this.groups.element, 'subscription-groups-title');
    void this.groups.show(accountId, fromChoices ? () => this.returnToChoices('[data-subscription-groups]') : undefined);
  }

  private back() {
    if (!this.groups.element.hidden) this.groups.back(true);
    else if (!this.address.hidden) this.returnToChoices('[data-remote-subscribe]');
    else this.close();
  }

  close() { if (this.dialog.open) this.dialog.close(); }
}
