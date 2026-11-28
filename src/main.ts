import { t, ht, getLocale, isLocale } from '../electron/i18n.mjs';
import { productName } from '../package.json';
import type { BootState, DocumentFile, Settings, Workspace, RecentFile, WorkspaceRequest, DocumentStatus } from '../shared/meki';
import { WorkspaceUI, type OpenLocation } from './workspace-ui';
import { revealResearchPassage } from './research-search-location';
import { researchLinkId } from '../electron/research-links.mjs';
import { ResearchWorkspace } from './research-workspace';
import { WritingEditor } from './editor';
import { WritingTools } from './writing-tools';
import { DocumentTabs } from './document-tabs';
import { DocumentMenu } from './document-menu';
import { PaneWorkspace, type DockRequest } from './pane-workspace';
import { SnapshotDialog } from './snapshots';
import { MediaController } from './media-controller';
import { OutlinePanel } from './outline-panel';
import { FormatMenu } from './format-menu';
import { Shortcuts } from './shortcuts';
import { SidebarSettings } from './sidebar-settings';
import { SidebarRail } from './sidebar-rail';
import { AttachmentOrganizer } from './attachment-organizer';
import { UpdateDialog } from './update-dialog';
import { AboutDialog } from './about-dialog';
import { ImageHostingDialog } from './image-hosting';
import { ImageActions } from './image-actions';
import { icon, logo } from './icons';
import brandWordmark from './brand-wordmark.svg?raw';
import { welcome } from './welcome';
import { exportHTML } from './export';
import { ExportDialog } from './export-dialog';
import { prepareExportAssets, installDiagramActions } from './export-assets';
import type { ExportOptions } from '../shared/export';
import { renderMath } from './math-engine';
import { installMathCopyActions } from './math-copy';
import { normalizeCustomCss, writingAppearance, writingFont } from './appearance';
import { FontPicker } from './font-picker';
import { uiFontSizes } from '../electron/theme-format.mjs';
import { ThemePicker } from './theme-picker';
import { editorViewCtx } from '@milkdown/kit/core';
import './style.css';
import { installWindowChrome } from './window-chrome';
import './print.css';
import './formula.css';
import './settings.css';
import './writing-tools.css';
import './editing-tools.css';
import './dropdowns.css';
import { installInputSuggestions } from './input-suggestions';

installInputSuggestions();

const escapeHTML = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const el = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const button = (action: string, label: string, glyph: string, cls = '') => `<button type="button" class="icon-button ${cls}" data-action="${action}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;

document.querySelector('#app')!.innerHTML = `
<div class="shell" id="shell">
  <aside id="app-sidebar" class="sidebar" aria-label="${ht("文档导航")}">
    <div class="sidebar-content">
      <div class="brand"><button type="button" class="brand-mark" data-action="about" title="${ht("关于 {0}", productName)}" aria-label="${ht("关于 {0}", productName)}">${logo}</button><span class="brand-wordmark" role="img" aria-label="${productName}">${brandWordmark}</span></div>
      <nav id="research-sidebar" hidden aria-label="${ht("项目导航")}"></nav>
      <div class="file-actions"><button class="open-button" data-action="open" aria-label="${ht("打开文稿")}">${icon('folder')}<span>${ht("打开文稿")}</span><kbd id="open-shortcut">Ctrl O</kbd></button>${button('new', t("新建文稿"), 'plus')}</div>
      <div class="workspace-selector">
        <button type="button" id="workspace-switch" class="workspace-switch" aria-label="${ht("切换工作区")}" aria-haspopup="menu" aria-expanded="false" aria-controls="workspace-switch-menu" title="${ht("切换工作区")}">
          ${icon('folders', 16)}<span><small>${ht("工作区")}</small><strong id="workspace-name">${ht("个人写作空间")}</strong></span>${icon('select', 14)}
        </button>
        <div id="workspace-switch-menu" class="popover workspace-switch-menu" role="menu" aria-label="${ht("切换工作区")}" tabindex="-1" hidden></div>
      </div>
      <button type="button" class="research-entry-button" data-action="research" aria-pressed="false" aria-label="${ht("研究项目")}">${icon('diagram', 16)}<span>${ht("研究项目")}</span></button>
      <div class="sidebar-tabs" role="tablist" aria-label="${ht("导航方式")}"><button role="tab" data-tab="files" aria-selected="false" aria-label="${ht("文件")}">${icon('page', 17)}<span>${ht("文件")}</span></button><button role="tab" class="active" data-tab="outline" aria-selected="true" aria-label="${ht("大纲")}">${icon('list', 17)}<span>${ht("大纲")}</span></button></div>
      <div id="files-panel" hidden><div class="file-filter">${icon('search', 15)}<input id="file-filter" placeholder="${ht("搜索文件")}" aria-label="${ht("搜索本地文件")}"></div><div id="file-list"></div></div>
      <nav id="outline-panel" aria-label="${ht("文档大纲")}"><div id="outline-list"></div></nav>
      <div class="sidebar-bottom"><button type="button" id="sidebar-settings-button" aria-label="${ht("设置")}" class="sidebar-settings-button" aria-haspopup="menu" aria-expanded="false" aria-controls="sidebar-settings-menu">${icon('settings', 16)}<span>${ht("设置")}</span></button>${button('updates', t("检查更新"), 'refresh', 'update-entry sidebar-footer-icon')}${button('help', t("使用指南与快捷键"), 'help', 'sidebar-footer-icon')}</div>
    </div>
  </aside>
  <section class="main-area">
    <div class="research-reader-scrim" aria-hidden="true"></div>
    <section id="document-surface">
    <header class="research-reader-header">
      <div class="research-reader-identity">
        ${button('research-reader-back', ht("返回研究列表"), 'back')}
        <span id="research-reader-mark" aria-hidden="true"></span>
        <div class="research-reader-heading"><span id="research-reader-context"></span><h2 id="research-reader-title" tabindex="-1"></h2></div>
      </div>
      <div class="research-reader-utilities"><button type="button" id="research-field-toggle" aria-haspopup="dialog" hidden>${icon('list', 15)}<span>${ht("字段口径")}</span></button><button type="button" id="research-reference-toggle" aria-expanded="false" aria-controls="research-reader-related" hidden>${icon('link', 15)}<span>${ht("证据与关联")}</span>${icon('down', 12)}</button></div>
      <div class="research-reader-actions">
        <button type="button" class="icon-button" data-peek-step="-1" hidden title="${ht("上一条记录")}" aria-label="${ht("上一条记录")}">${icon('back', 15)}</button>
        <button type="button" class="icon-button" data-peek-step="1" hidden title="${ht("下一条记录")}" aria-label="${ht("下一条记录")}">${icon('chevron', 15)}</button>
        <button type="button" class="secondary-button" data-action="research-edit-body" aria-pressed="false">${icon('edit', 15)}<span>${ht("编辑正文")}</span></button>
        ${button('research-close-reader', ht("关闭正文侧栏"), 'close')}
      </div>
    </header>
    <header class="titlebar">
      <div class="document-location">${button('sidebar', t("显示或隐藏侧栏"), 'layout')}<span class="breadcrumb">${ht("文稿")}</span>${icon('chevron', 12)}<span id="document-name" tabindex="0">${ht("开始写作.md")}</span><span class="dirty-dot" id="dirty-dot" hidden></span></div>
      <div class="title-actions"><button id="toggle-autosave" class="lifecycle-button" data-action="toggle-autosave" aria-pressed="false">${ht("自动保存：关")}</button><button class="lifecycle-button" data-action="snapshots">${ht("版本历史")}</button><span class="save-state" id="save-state"><span class="saved-tick">✓</span> ${ht("就绪")}</span><button class="save-button" data-action="save">${icon('save', 15)}<span>${ht("保存")}</span></button></div>
    </header>
    <div class="research-document-tools"><div id="research-reader-related" hidden></div>
    <div class="formatbar" aria-label="${ht("编辑工具栏")}">
      <div class="format-actions"><select id="heading-format" aria-label="${ht("段落样式")}"><option value="paragraph">${ht("正文")}</option><option value="h1">${ht("一级标题")}</option><option value="h2">${ht("二级标题")}</option><option value="h3">${ht("三级标题")}</option></select><span class="divider"></span><button class="icon-button text-icon" data-format="bold" title="${ht("粗体 Ctrl/⌘ B")}" aria-label="${ht("粗体")}"><b>B</b></button><button class="icon-button text-icon" data-format="italic" title="${ht("斜体 Ctrl/⌘ I")}" aria-label="${ht("斜体")}"><i>I</i></button><button class="icon-button" data-format="list" title="${ht("无序列表")}" aria-label="${ht("无序列表")}">${icon('list')}</button><span class="divider"></span>${button('math', t("插入数学公式"), 'formula')}${button('diagram', t("插入 Mermaid 图表"), 'diagram')}<button class="icon-button" data-format="code" title="${ht("插入代码块")}" aria-label="${ht("插入代码块")}">${icon('source')}</button>${button('image', t("插入图片"), 'image')}</div>
      <div class="view-actions"><div class="mode-switch" aria-label="${ht("编辑模式")}"><button data-mode="visual" class="active" aria-pressed="true">${ht("编辑")}</button><button data-mode="source" aria-pressed="false">${ht("源码")}</button></div><span class="divider"></span>${button('find', t("查找文稿 Ctrl/⌘ F"), 'search')}${button('focus', t("专注模式"), 'focus')}${button('style', t("外观与排版"), 'style')}${button('export', t("导出文稿"), 'export')}</div>
    </div>
    </div>
    <div id="recovery-banner" class="recovery-banner" hidden><span>${ht("已恢复文稿内容，尚未写入文件。确认后请手动保存。")}</span><button data-action="dismiss-recovery" aria-label="${ht("关闭恢复提示")}">${icon('close', 14)}</button></div>
    <div id="find-panel" class="find-panel" hidden>${icon('search', 16)}<input id="find-query" placeholder="${ht("查找文稿中的文字")}" aria-label="${ht("查找文字")}"><span id="find-count"></span>${button('find-prev', t("上一个匹配"), 'back')}${button('find-next', t("下一个匹配"), 'chevron')}${button('find-close', t("关闭查找"), 'close')}</div>
    <main class="document-scroll" id="document-scroll"><div id="loading" class="loading">${ht("正在准备你的写作空间…")}</div><div id="visual-editor" class="editor-host" aria-label="${ht("即时预览编辑区")}"></div><div id="source-editor" hidden></div></main>
    <footer class="statusbar"><span id="document-state">${ht("本地 Markdown")}</span><span class="footer-right"><span id="word-count">${ht("0 字")}</span><span class="footer-separator">·</span><span id="reading-time">${ht("1 分钟阅读")}</span><button data-action="style" id="font-status">18 px</button><span class="encoding">UTF-8</span></span></footer>
    </section>
  </section>
</div>
<div class="popover style-panel" id="style-panel" hidden>
  <label class="setting-row">Language / 语言<select id="ui-language" aria-label="Language / 语言"><option value="zh-CN">简体中文</option><option value="en">English</option></select></label>
  <p class="setting-note" id="language-restart-note" role="status" hidden>${ht('语言设置已保存。退出并重新打开应用后，所有窗口将使用所选语言。')}</p>
  <div class="popover-title">${ht("外观与排版")}</div>
  <div id="theme-choices" class="theme-choices" role="group" aria-label="${ht("主题")}"></div>
  <div class="theme-tools"><button type="button" data-action="install-theme-package">${icon('plus', 14)} ${ht("导入主题")}</button><button type="button" data-action="remove-theme-package" hidden>${ht("移除当前主题")}</button></div>
  <div id="font-picker"></div>
  <div class="document-typesetting">
    <label class="setting-row">${ht("正文宽度")}<select id="line-width"><option value="640">${ht("紧凑 · 640")}</option><option value="760">${ht("适中 · 760")}</option><option value="900">${ht("舒展 · 900")}</option><option value="1040">${ht("宽版 · 1040")}</option><option value="1200">${ht("超宽 · 1200")}</option></select></label>
    <label class="setting-row">${ht("公式编号")}<select id="math-numbering"><option value="none">${ht("仅手动编号")}</option><option value="ams">${ht("AMS 环境自动编号")}</option><option value="all">${ht("所有独立公式自动编号")}</option></select></label>
    <label class="setting-row">${ht("物理公式宏")}<input id="math-physics" type="checkbox" aria-label="${ht("启用物理公式宏")}"></label>
    <button class="theme-edit-button" data-action="custom-theme">${ht("自定义正文 CSS")} <span>${ht("编辑或导入 →")}</span></button>
    <details class="layout-settings">
      <summary>${ht("高级布局")}</summary>
      <label class="setting-row"><span>${ht("取消正文宽度上限")}</span><input id="unlimited-width" type="checkbox" aria-describedby="unlimited-width-note"></label>
      <p class="setting-note" id="unlimited-width-note">${ht("使用窗口可用宽度并保留留白。仅影响编辑区域，不改变导出宽度。")}</p>
    </details>
    <p class="setting-note">${ht("正文排版用于编辑和导出。自定义字体需在阅读设备上安装。")}</p>
  </div>
</div>
<div class="popover export-panel" id="export-panel" hidden><span class="menu-label">${ht("导出当前文稿")}</span><button data-action="export-options">${icon('export')}<span>${ht("格式与导出设置…")}<small>${ht("PDF 纸张、PNG、Word、EPUB、无样式 HTML")}</small></span></button><button data-action="export-html">${icon('source')}<span>${ht("快速导出 HTML")}<small>${ht("包含排版、公式、图表与本地图片")}</small></span></button><button data-action="export-pdf">${icon('page')}<span>${ht("快速导出 PDF")}<small>${ht("A4 纵向 · 默认边距")}</small></span></button><button data-action="import-document">${icon('open')}<span>${ht("导入 Word / HTML…")}<small>${ht("转换为新 Markdown 文稿，原文件保留")}</small></span></button><button data-action="saveAs">${icon('save')}<span>${ht("Markdown 另存为")}<small>${ht("可在任何文本编辑器中打开")}</small></span></button></div>
<dialog id="math-dialog"><form method="dialog"><div class="dialog-heading"><div><span class="eyebrow">MATHEMATICS</span><h2>${ht("让公式清晰呈现")}</h2></div><button value="cancel" class="icon-button" aria-label="${ht("关闭公式窗口")}">${icon('close')}</button></div><label class="field-label" for="math-input">${ht("LaTeX 公式")}</label><textarea id="math-input" rows="3" spellcheck="false" placeholder="${ht("例如：\\frac{a}{b} 或 E = mc^2")}"></textarea><div class="math-examples"><button type="button" data-math-example="E = mc^2">${ht("能量")}</button><button type="button" data-math-example="\\frac{a}{b}">${ht("分式")}</button><button type="button" data-math-example="\\int_0^1 x^2\\,dx = \\frac{1}{3}">${ht("积分")}</button></div><div class="math-preview" id="math-preview"></div><div class="dialog-actions"><select id="math-kind" aria-label="${ht("公式显示方式")}"><option value="block">${ht("独立公式块")}</option><option value="inline">${ht("行内公式")}</option></select><button class="primary-button" type="button" data-action="insert-math">${ht("插入公式")}</button></div></form></dialog>
<dialog id="theme-dialog"><form method="dialog">
  <div class="dialog-heading"><div><span class="eyebrow">YOUR WRITING STYLE</span><h2>${ht("定义你的正文风格")}</h2></div><button value="cancel" class="icon-button" aria-label="${ht("关闭主题窗口")}">×</button></div>
  <p class="theme-help">${ht("设置标题、段落、颜色和间距。支持")} <code>body</code>、<code>.meki-document</code>、<code>.ProseMirror</code> ${ht("作为正文容器；仅应用排版规则，图片和网络字体不会加载。")}</p>
  <label class="field-label" for="custom-css">${ht("正文 CSS")}</label>
  <textarea id="custom-css" rows="11" spellcheck="false" placeholder="h1 { color: #416b5b; }&#10;p { line-height: 1.9; }"></textarea>
  <p id="theme-feedback" role="status"></p>
  <div class="dialog-actions"><div><button type="button" class="secondary-button" data-action="import-theme">${ht("导入 CSS")}</button><button type="button" class="text-button" data-action="reset-theme">${ht("清除 CSS")}</button></div><button type="button" class="primary-button" data-action="apply-theme">${ht("应用 CSS")}</button></div>
</form></dialog>
<dialog id="help-dialog"><form method="dialog"><div class="dialog-heading"><div><span class="eyebrow">${productName}</span><h2>${ht("开始一页新的想法")}</h2></div><button value="close" class="icon-button" aria-label="${ht("关闭指南")}">${icon('close')}</button></div><p>${ht("直接在编辑区写作，Markdown 标记会自动变成排版。在空白行输入")} <code>/</code> ${ht("插入标题、列表、表格或公式。")}</p><p>${ht("工具栏的“插入 Mermaid 图表”会创建可编辑的流程图。也可用")} <code>\`\`\`mermaid</code> ${ht("代码围栏输入图表，点击预览编辑源码；HTML 和 PDF 会保留图表。")}</p><div class="shortcut-list"><span>${ht("新建文稿")}</span><kbd>Ctrl / ⌘ N</kbd><span>${ht("打开文件")}</span><kbd>Ctrl / ⌘ O</kbd><span>${ht("保存文件")}</span><kbd>Ctrl / ⌘ S</kbd><span>${ht("另存为")}</span><kbd>Ctrl / ⌘ Shift S</kbd><span>${ht("源码与编辑切换")}</span><kbd>Ctrl / ⌘ /</kbd><span>${ht("查找")}</span><kbd>Ctrl / ⌘ F</kbd><span>${ht("专注模式")}</span><kbd>Ctrl / ⌘ Shift F</kbd></div><p class="help-note">${ht("未保存的修改会自动保留为本地恢复草稿。自动写回默认关闭，可在标签栏“文稿与保存”中开启。公式支持常用 LaTeX 数学语法。")}</p><button class="primary-button" value="close">${ht("开始写作")}</button></form></dialog>
<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>`;

let current: DocumentFile = { path: null, name: t("开始写作.md"), content: welcome, revision: null };
let settings: Settings;
let workspace: Workspace | null = null;
let recentFiles: RecentFile[] = [];
let editor: WritingEditor;
let panes: PaneWorkspace;
let writingTools: WritingTools | undefined;
let media: MediaController | undefined;
let documentId = 0;
let outline: OutlinePanel | undefined;
let formatMenu: FormatMenu | undefined;
let shortcuts: Shortcuts | undefined;
let updateDialog: UpdateDialog | undefined;
let aboutDialog: AboutDialog | undefined;
let busy = false;
let operationFinished = Promise.resolve();
let closeRequested = false;
let ready = false;
let draftTimer: ReturnType<typeof setTimeout>;
let draftMaxTimer: ReturnType<typeof setTimeout> | undefined;
let outlineTimer: ReturnType<typeof setTimeout>;
let toastTimer: ReturnType<typeof setTimeout>;
let platform = '';
let syncingWorkspace = false;
let composing = false;
let savingAutomatically = false;
let researchEditing = false;
interface ResearchReaderStep { tabId: string; scroll: number; editing: boolean; link?: { selector: string; index: number } }
const researchReaderHistory: ResearchReaderStep[] = [];
let researchRelatedMarkup = '';
const researchReferenceToggle = el<HTMLButtonElement>('#research-reference-toggle');
const researchFieldToggle = el<HTMLButtonElement>('#research-field-toggle');
researchFieldToggle.addEventListener('click', () => researchUI.showReaderFields(current.path, researchFieldToggle));
const researchRelatedPanel = el('#research-reader-related');
researchReferenceToggle.addEventListener('click', () => {
  const expanded = researchReferenceToggle.getAttribute('aria-expanded') !== 'true';
  researchReferenceToggle.setAttribute('aria-expanded', String(expanded));
  researchRelatedPanel.hidden = !expanded;
});
let observedReaderTitle: HTMLElement | null = null;
let readerTitleObserver: IntersectionObserver | undefined;
function syncReaderTitle(reading: boolean) {
  const title = el('#research-reader-title');
  const heading = reading ? document.querySelector<HTMLElement>(`${researchUI.readOnly ? '#research-shared-document' : '#visual-editor'} .ProseMirror > h1:nth-child(1 of :not(.ProseMirror-widget, .prosemirror-virtual-cursor))`) : null;
  const target = heading && heading.textContent?.trim() === title.textContent?.trim() ? heading : null;
  if (target === observedReaderTitle) return;
  readerTitleObserver?.disconnect();
  observedReaderTitle = target;
  const label = el('.research-reader-heading');
  const root = target?.closest('.document-scroll');
  if (!target || !root) { label.classList.remove('body-title-visible'); return; }
  const bounds = target.getBoundingClientRect();
  const viewport = root.getBoundingClientRect();
  label.classList.toggle('body-title-visible', bounds.bottom > viewport.top && bounds.top < viewport.bottom);
  readerTitleObserver = new IntersectionObserver(([entry]) => {
    if (observedReaderTitle === target) label.classList.toggle('body-title-visible', entry.isIntersecting && entry.intersectionRect.height > 0);
  }, { root });
  readerTitleObserver.observe(target);
}
let lifecycleSettingsQueue: Promise<void> = Promise.resolve();
let lifecycleSettingsPending = 0;
const externalBanner = document.createElement('div');
externalBanner.id = 'external-banner'; externalBanner.className = 'external-banner'; externalBanner.hidden = true;
externalBanner.innerHTML = `<span id="external-message"></span><button data-action="reload-document">${ht("重新载入")}</button><button data-action="saveAs">${ht("另存为")}</button><button data-action="dismiss-external">${ht("保留当前内容")}</button>`;
el('#recovery-banner').after(externalBanner);
const workspaceUI = new WorkspaceUI({ platform: () => platform, document: () => current, open: location => dispatch('workspace-open', location), operation: request => dispatch('workspace-operation', request), choose: () => dispatch('folder'), openFolder: path => perform(() => openRecentFolder(path), false, true), refresh: () => dispatch('refresh'), blocked: () => !ready || busy || Boolean(document.querySelector('dialog[open]')), closePopovers, notify });
const documents = new DocumentTabs({ editor: () => editor, settings: () => settings, platform: () => platform, panes: () => panes,
  active: doc => { documentId++; outline?.reset(); current = doc; }, updated: () => { renderOutline(); renderFiles(); updateStatus(); renderExternalStatus(); },
  dispatch: (command, payload) => { void dispatch(command, payload); }, notify });
const researchUI = new ResearchWorkspace(el('.main-area'), el('#research-sidebar'), {
  root: () => workspace?.root, settings: () => settings, readerCreated: ed => writingTools?.connect(ed), blocked: () => !ready || busy, whenIdle,
  open: (root, id, origin, edit, sourceProjectId, locator, revision) => perform(async () => {
    if (researchUI.readOnly) {
      await researchUI.openSharedRecord(id, origin, locator);
      setResearchEditing(false);
      el('#research-reader-title').focus({ preventScroll: true });
      return;
    }
    const previous = captureResearchStep();
    if (previous && dirty()) await persistDraft();
    const linked = sourceProjectId ? await window.meki.openLinkedResearchSummary(root, sourceProjectId, id) : null;
    const doc = sourceProjectId ? linked?.document : await window.meki.openResearchRecord(root, id);
    if (!doc) return;
    if (linked) researchUI.rememberReaderContext(linked.context);
    await loadResearchDocument(doc);
    const switched = Boolean(previous && previous.tabId !== documents.activeId);
    if (origin && switched) researchReaderHistory.length = 0;
    else rememberResearchStep(previous);
    researchUI.openReader(origin);
    setResearchEditing(Boolean(edit) || dirty());
    if (edit) editor.focus();
    else el('#research-reader-title').focus({ preventScroll: true });
    if (switched) animateResearchDocument(1);
    if (locator?.kind === 'paragraph' || locator?.kind === 'trial') {
      const found = revealResearchPassage(el('#visual-editor .ProseMirror'), locator, current.content);
      if (!found) notify(t("原段落已变化，请重新搜索。"));
      else if (revision && revision !== doc.revision) notify(t("引用后的文稿有更新，请核对当前内容。"));
    }
  }, true),
  closeReader: closeResearchReader,
  expandNavigation: () => sidebarRail.setExpanded(true),
  openProject: path => openResearchProject(path),
  notify,
});
new DocumentMenu({ current: () => current, document: id => documents.tabs.find(tab => tab.id === id)?.document,
  platform: () => platform, blocked: () => !ready || busy || Boolean(document.querySelector('dialog[open]')), notify });
const snapshotDialog = new SnapshotDialog({ documents, platform: () => platform, settings: () => settings, run: action => perform(action, true, true), notify });
const sidebarRail = new SidebarRail(sidebar => changeSettings({ sidebar }));
const sidebarSettings = new SidebarSettings({
  blocked: () => !ready || busy,
  closeOthers: () => { closePopovers(); el('#lifecycle-settings').hidden = true; el('#window-panel').hidden = true; },
  open: action => dispatch(action),
});
const attachmentOrganizer = new AttachmentOrganizer({ document: () => current, activeId: () => documents.activeId,
  editor: () => editor, run: action => perform(action, true, true), pause: () => { documents.active.paused = 'attachments'; }, persist: persistDraft, notify });
const imageHostingDialog = new ImageHostingDialog({ document: () => current, activeId: () => documents.activeId,
  editor: () => editor, settings: () => settings, saveSettings: async patch => { settings = await window.meki.updateSettings(patch); applySettings(); },
  run: action => perform(action, true, true), pause: () => { documents.active.paused = 'attachments'; }, persist: persistDraft, notify });
new ImageActions({ editor: () => editor, document: () => current, activeId: () => documents.activeId, settings: () => settings,
  run: action => perform(action, true, true), pause: () => { documents.active.paused = 'attachments'; }, persist: persistDraft,
  upload: source => imageHostingDialog.uploadDocument(source), notify });
const documentStyle = document.createElement('style');
documentStyle.id = 'document-appearance';
document.head.appendChild(documentStyle);
const themePicker = new ThemePicker(el('#theme-choices'), el('[data-action="remove-theme-package"]'));
const fontPicker = new FontPicker(el('#font-picker'), changeSettings);
const mathPreviewStyle = document.createElement('style');
document.head.appendChild(mathPreviewStyle);
const dirty = () => documents.dirty();
function notify(message: string, error = false) {
  clearTimeout(toastTimer); const toast = el('#toast'); toast.textContent = message.replace(/^Error: (Error invoking remote method '[^']+': Error: )?/, '');
  toast.classList.toggle('error', error); toast.hidden = false; toastTimer = setTimeout(() => { toast.hidden = true; }, error ? 6500 : 3500);
}
async function whenIdle() {
  while (busy) await operationFinished;
}
async function perform(fn: () => Promise<void>, freezeDocument = false, propagateError = false) {
  if (busy || !ready) { if (propagateError) throw new Error(t("正在处理上一个操作，请稍后再试。")); return; }
  busy = true;
  document.body.classList.add('is-busy');
  let finish!: () => void;
  operationFinished = new Promise(resolve => { finish = resolve; });
  try {
    if (freezeDocument) { editor.flush(); el('#editor-workspace').inert = true; el('.formatbar').inert = true; }
    await fn();
  } catch (error) { if (propagateError) throw error; notify(String(error), true); }
  finally {
    el('#editor-workspace').inert = false; el('.formatbar').inert = false;
    busy = false;
    finish();
    document.body.classList.remove('is-busy'); updateStatus();
    if (closeRequested) { closeRequested = false; queueMicrotask(() => { void dispatch('close-request'); }); }
  }
}
function updateStatus() {
  if (!ready) return;
  el('#document-name').textContent = current.name;
  el('#document-name').title = current.path || t("尚未保存到文件");
  if (researchUI.readerOpen) {
    const shared = researchUI.sharedReader.document;
    const label = researchUI.readerLabel(shared ? researchUI.sharedDocumentPath || null : current.path);
    researchFieldToggle.hidden = !label?.hasFields;
    researchUI.selectReaderItem(label?.id, label?.linkedProject);
    el('#research-reader-title').textContent = label?.title || current.name;
    el('#research-reader-mark').innerHTML = label?.mark || '';
    el('#research-reader-context').textContent = [label?.context || t("资料"), shared ? t("只读") : dirty() ? t("未保存") : ''].filter(Boolean).join(' · ');
    const back = el<HTMLButtonElement>('[data-action="research-reader-back"]');
    const backLabel = (shared ? researchUI.sharedReader.canGoBack : previousResearchStep()) ? t("返回上一份文档") : t("返回研究列表");
    back.setAttribute('aria-label', backLabel);
    back.title = backLabel;
  }
  if (researchUI.readerOpen && !researchEditing) {
    readingEditor().crepe.editor.action(ctx => researchUI.showReaderFigures(researchUI.sharedDocumentPath || current.path, ctx.get(editorViewCtx)));
  } else researchUI.clearReaderFigures();
  const related = researchUI.readerOpen ? researchUI.readerRelated(researchUI.sharedDocumentPath || current.path) : '';
  if (related !== researchRelatedMarkup) {
    researchRelatedMarkup = related;
    researchRelatedPanel.innerHTML = related;
  }
  if (!researchUI.readerOpen) researchReferenceToggle.setAttribute('aria-expanded', 'false');
  researchReferenceToggle.hidden = !related;
  researchRelatedPanel.hidden = !related || (!researchEditing && researchReferenceToggle.getAttribute('aria-expanded') !== 'true');
  el('#dirty-dot').hidden = !dirty();
  el('#save-state').innerHTML = savingAutomatically ? t("自动保存中…") : busy ? t("处理中…") : dirty() ? `<span class="unsaved-tick">●</span> ${ht("未保存")}` : current.path ? `<span class="saved-tick">✓</span> ${ht("已保存")}` : t("本地文稿");
  el('#toggle-autosave').textContent = t("自动保存：{0}", settings.autoSave ? t("开") : t("关"));
  el('#toggle-autosave').setAttribute('aria-pressed', String(settings.autoSave));
  el('#toggle-autosave').title = settings.autoSave ? t("停止输入 {0} 秒后保存。点击关闭；标签栏 ••• 可设置间隔。", settings.autoSaveInterval) : t("点击开启自动保存；标签栏 ••• 可设置保存和版本记录间隔。");
  el('#document-state').textContent = documents.pauseMessage() || (settings.autoSave ? current.path ? t("停止输入 {0} 秒后自动保存", settings.autoSaveInterval) : t("未命名文稿 · 请先保存到文件") : editor.mode === 'source' ? t("Markdown 源码") : t("即时预览"));
  documents.render();
  syncReaderTitle(researchUI.readerOpen && !researchEditing);
  const cjk = (current.content.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
  const words = (current.content.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, ' ').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
  el('#word-count').textContent = t("{0} 字", (cjk + words).toLocaleString(getLocale()));
  el('#reading-time').textContent = t("{0} 分钟阅读", Math.max(1, Math.ceil((cjk + words) / 400)));
  void window.meki.setDocumentState({ name: current.name, path: current.path, dirty: dirty() }).catch(() => {});
}
async function persistDraft() {
  clearTimeout(draftTimer);
  clearTimeout(draftMaxTimer); draftMaxTimer = undefined;
  await documents.persist();
}
function scheduleDraft() {
  const persist = () => { void persistDraft().catch(error => notify(t("草稿保存失败：{0}", error), true)); };
  clearTimeout(draftTimer); draftTimer = setTimeout(persist, 600);
  draftMaxTimer ??= setTimeout(persist, 5000);
}
function connectEditor(value: WritingEditor, visual: HTMLElement) {
  writingTools?.connect(value); formatMenu?.connect(value); return media?.connect(value, visual);
}
function changed(content: string) {
  if (content === current.content) return;
  current.content = content; documents.touched(); updateStatus();
  scheduleDraft();
  clearTimeout(outlineTimer); outlineTimer = setTimeout(renderOutline, 250);
}
function renderOutline() {
  outline?.update(current.content);
}
function renderFiles() {
  workspaceUI.render(workspace, current.path, recentFiles);
}

async function synchronizeWorkspace() {
  if (!ready || busy || syncingWorkspace || document.hidden || document.querySelector('dialog[open]')) return;
  syncingWorkspace = true;
  const selected = documents.active, documentPath = current.path, revision = current.revision, root = workspace?.root;
  try {
    const [tree, status] = await Promise.allSettled([root ? window.meki.refreshWorkspace() : Promise.resolve(null), documentPath ? window.meki.checkDocument(documentPath,revision) : Promise.resolve(null)]);
    if (busy) return;
    if (tree.status === 'fulfilled' && root === workspace?.root && tree.value && JSON.stringify(tree.value) !== JSON.stringify(workspace)) { workspace = tree.value; renderFiles(); }
    if (status.status === 'fulfilled' && selected === documents.active && documentPath === current.path && revision === current.revision) {
      selected.status = status.value;
      if (status.value && status.value.state !== 'unchanged' && !['history', 'recovered'].includes(selected.paused || '')) selected.paused = 'external';
      // A transient replacement or a reverted external edit may leave a pause
      // after the disk returns to our saved revision. Other pause reasons still
      // require the user's explicit save; autosave rechecks the revision itself.
      else if (status.value?.state === 'unchanged' && selected.paused === 'external') selected.paused = null;
      renderExternalStatus(); updateStatus();
    }
    await researchUI.refresh();
    if (researchUI.readerOpen) updateStatus();
  } finally { syncingWorkspace = false; }
}
function renderExternalStatus() {
  const tab = documents.active, status = tab?.status;
  externalBanner.hidden = !status || status.state === 'unchanged' || `${status.state}:${status.revision}` === tab.acknowledged;
  if (!externalBanner.hidden) {
    el('#external-message').textContent = status!.state === 'missing' ? t("磁盘文件已移走或删除。编辑内容仍在；自动保存已暂停。") : t("磁盘文件已被其他程序修改。编辑内容保持不变；自动保存已暂停。");
    externalBanner.querySelector<HTMLButtonElement>('[data-action="reload-document"]')!.disabled = status!.state === 'missing';
  }
}

function remapDocumentPath(filePath: string, from: string, to: string | null): string | null | undefined {
  const slash = (value: string) => value.replace(/\\/g,'/').replace(/\/$/,'');
  const source = slash(from), file = slash(filePath);
  const key = (value: string) => platform === 'win32' ? value.toLocaleLowerCase() : value;
  if (key(file) !== key(source) && !key(file).startsWith(`${key(source)}/`)) return undefined;
  return to === null ? null : to + file.slice(source.length).replace(/\//g,to.includes('\\')?'\\':'/');
}

async function openLocation(location: OpenLocation, keepReader = false, previous?: ResearchReaderStep) {
  const inProject = keepReader && researchUI.readerOpen;
  let changedDocument = false;
  if (location.path !== current.path) {
    if (previous && dirty()) await persistDraft();
    const doc = await window.meki.openDocument(location.path); if (!doc) return;
    if (inProject) {
      await loadResearchDocument(doc);
      changedDocument = rememberResearchStep(previous);
      if (changedDocument) setResearchEditing(dirty());
    } else await loadDocument(doc);
  }
  if (!inProject) hideResearch();
  if (location.line) { switchMode('source'); editor.goToLine(location.line, location.column || 1); }
  else if (location.anchor) {
    switchMode('visual');
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const target = [...el('#visual-editor').querySelectorAll<HTMLElement>('[id]')].find(node => node.id === location.anchor);
    if (target) target.scrollIntoView({block:'center'}); else notify(t("没有找到标题锚点：{0}", location.anchor));
  } else if (!inProject) editor.focus();
  if (inProject && changedDocument) {
    el('#research-reader-title').focus({ preventScroll: true });
    animateResearchDocument(1);
  }
}
async function openRecentFolder(path: string) {
  workspace = await window.meki.openRecentFolder(path); setSidebarTab('files'); renderFiles();
  await researchUI.refresh();
}

async function openResearchProject(path?: string, demo = false) {
  await perform(async () => {
    if (researchUI.readerOpen) await persistDraft();
    const result = demo ? await window.meki.createResearchDemo() : await window.meki.openResearchProject(path);
    if (!result) return;
    researchUI.closeProjects();
    researchUI.useLocalProject();
    researchReaderHistory.length = 0;
    setResearchEditing(false);
    workspace = result;
    setSidebarTab('files'); renderFiles();
    await showResearch();
  }, true);
}

async function workspaceOperation(request: WorkspaceRequest) {
  const result = await window.meki.workspaceOperation(request); if (!result) return;
  workspace = result.workspace;
  if (result.previousPath && ['move','rename','trash'].includes(result.action)) {
    recentFiles = recentFiles.flatMap(file => { const path = remapDocumentPath(file.path,result.previousPath!,result.path); return path === null ? [] : [{...file,path:path || file.path,name:path ? path.split(/[\\/]/).pop()! : file.name}]; });
    workspaceUI.remap(filePath => remapDocumentPath(filePath,result.previousPath!,result.path));
    documents.remap(filePath => remapDocumentPath(filePath,result.previousPath!,result.path));
    await persistDraft(); updateStatus();
  }
  renderFiles();
  if (result.action === 'create-file' && result.path) { const doc = await window.meki.openDocument(result.path); if (doc) await loadDocument(doc); }
  notify(result.warning || (result.action === 'trash' ? t("已移入系统回收站，当前文稿内容仍保留") : t("文件操作已完成")), Boolean(result.warning));
}
function applyInterfaceTypography() {
  const style = document.documentElement.style;
  style.setProperty('--ui', writingFont({ font: settings.uiFont, fontFamily: settings.uiFontFamily }));
  style.setProperty('--ui-scale', String(settings.uiFontSize / uiFontSizes.standard));
  fontPicker.apply(settings);
}
function applySettings() {
  el<HTMLSelectElement>('#ui-language').value = settings.locale;
  el('#language-restart-note').hidden = settings.locale === getLocale();
  themePicker.apply(settings);
  document.documentElement.dataset.font = settings.font;
  document.documentElement.style.setProperty('--body-font', writingFont(settings));
  document.documentElement.style.setProperty('--writing-size', `${settings.fontSize}px`);
  document.documentElement.style.setProperty('--line-width', `${settings.lineWidth}px`);
  document.body.classList.toggle('unlimited-width', settings.unlimitedWidth);
  document.body.classList.toggle('focus-mode', settings.focus && !researchUI.visible);
  sidebarRail.apply(settings.sidebar);
  applyInterfaceTypography();
  el<HTMLSelectElement>('#math-numbering').value = settings.mathNumbering;
  el<HTMLInputElement>('#math-physics').checked = settings.mathPhysics;
  el<HTMLSelectElement>('#line-width').value = String(settings.lineWidth);
  el<HTMLSelectElement>('#line-width').disabled = settings.unlimitedWidth;
  el<HTMLInputElement>('#unlimited-width').checked = settings.unlimitedWidth;
  el('#font-status').textContent = `${settings.fontSize} px`;
  document.querySelector('[data-action="focus"]')?.classList.toggle('active', settings.focus);
  documentStyle.textContent = writingAppearance(settings);
  for (const view of panes?.views.values() || []) view.editor.updateSettings(settings);
  writingTools?.apply(settings);
  formatMenu?.apply(settings);
  outline?.apply(settings);
  shortcuts?.apply();
}
function applySettingsPatch(patch: Partial<Settings>) {
  settings = { ...settings, ...patch };
  if (Object.keys(patch).every(key => ['uiFont', 'uiFontFamily', 'uiFontSize'].includes(key))) applyInterfaceTypography();
  else applySettings();
}
function changeSettings(patch: Partial<Settings>) {
  applySettingsPatch(patch);
  void window.meki.updateSettings(patch).catch(error => notify(String(error), true));
}
function closePopovers() { el('#style-panel').hidden = true; el('#export-panel').hidden = true; sidebarSettings.close(); workspaceUI.closeFolderMenu(); }
function switchMode(mode: 'visual' | 'source') {
  if (editor.mode === mode) return; editor.flush(); editor.setMode(mode, current.content);
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach(button => { const active = button.dataset.mode === mode; button.classList.toggle('active', active); button.setAttribute('aria-pressed', String(active)); });
  updateStatus(); outline?.schedule();
}
async function loadDocument(doc: DocumentFile, recovered = false, keepProject = false) {
  clearTimeout(draftTimer);
  await documents.open(doc, recovered);
  if (!keepProject) hideResearch();
  if (doc.path) recentFiles = [{ path: doc.path, name: doc.name }, ...recentFiles.filter(f => f.path !== doc.path)].slice(0, 15);
  renderOutline(); renderFiles(); updateStatus();
}
async function loadResearchDocument(doc: DocumentFile) {
  const existing = doc.path ? documents.findPath(doc.path) : undefined;
  const reload = existing && !documents.dirty(existing) && existing.document.revision !== doc.revision;
  try {
    await loadDocument(doc, false, true);
    if (reload) await documents.reload(doc);
  } catch (error) {
    if (doc.path && !documents.findPath(doc.path)) await window.meki.releaseDocument(doc.path);
    throw error;
  }
}
async function save(saveAs = false) {
  if (!await documents.save(documents.active, saveAs)) return false;
  if (current.path) recentFiles = [{ path: current.path, name: current.name }, ...recentFiles.filter(f => f.path !== current.path)].slice(0, 15);
  if (workspace) workspace = await window.meki.refreshWorkspace().catch(() => workspace);
  renderFiles(); updateStatus(); notify(documents.recoveryError || t("已保存 · {0}", current.name), Boolean(documents.recoveryError)); return true;
}
async function mayReplace() {
  editor.flush(); if (!dirty()) return true;
  const answer = await window.meki.confirmDiscard(current.name);
  if (answer === 'cancel') return false;
  if (answer === 'save') return (await save()) && !dirty();
  return true;
}
function showMath() {
  closePopovers(); el<HTMLDialogElement>('#math-dialog').showModal(); updateMathPreview(); el<HTMLTextAreaElement>('#math-input').focus();
}
function updateMathPreview() {
  const latex = el<HTMLTextAreaElement>('#math-input').value.trim();
  if (!latex) { el('#math-preview').innerHTML = `<span class="math-placeholder">${ht("公式预览会出现在这里")}</span>`; return; }
  const result = renderMath(latex, el<HTMLSelectElement>('#math-kind').value === 'block', settings);
  mathPreviewStyle.textContent = result.css;
  el('#math-preview').innerHTML = result.html;
}
async function runExport(options: ExportOptions) {
  await perform(async () => {
    editor.flush(); const snapshot = { ...current }, appearance = { ...settings };
    if (options.theme && options.theme !== 'current') appearance.theme = options.theme;
    if (options.fontSize) appearance.fontSize = options.fontSize;
    if (['docx', 'epub', 'plain-html'].includes(options.kind)) { appearance.theme = 'paper'; appearance.customCss = ''; }
    let html = await prepareExportAssets(await exportHTML(snapshot.content, snapshot.name, snapshot.path, appearance, options.kind === 'docx'), options.kind);
    if (options.kind === 'pdf' && options.pdf?.pageBreakBeforeH1) html = html.replace('</head>', '<style>@media print { .meki-document > h1 ~ h1 { break-before:page; page-break-before:always; } }</style></head>');
    const output = await window.meki.exportFile({ ...options, html, suggestedName: snapshot.name.replace(/\.(md|markdown|mdown|txt)$/i, '') });
    if (output) notify(t("已导出 {0} · {1}{2}", options.kind.toUpperCase(), output.path.split(/[\\/]/).pop(), output.math ? t("；{0} 个可编辑公式，{1} 个公式保留为图片", output.math.editable, output.math.fallback) : ''));
  });
}
const exportDialog = new ExportDialog(runExport);
const editActions = new Set(['save', 'source', 'math', 'insert-math', 'diagram', 'image', 'replace', 'organize-attachments', 'upload-document-images', 'restore-version']);
const editorActions = new Set([...editActions, 'saveAs', 'find', 'find-next', 'find-prev', 'snapshots', 'history', 'export']);
function readingEditor() {
  return researchUI.readerOpen && researchUI.readOnly && researchUI.sharedReader.editor || editor;
}
function mayEditDocument() { return !researchUI.visible || (researchUI.readerOpen && researchEditing); }

function setResearchEditing(value: boolean) {
  value = value && !(researchUI.visible && researchUI.readOnly);
  if (value) researchUI.closeEvidence(false);
  researchEditing = value;
  const toolbar = el('.formatbar');
  const toolbarHost = el(researchUI.readerOpen && !value ? '.research-reader-utilities' : '.research-document-tools');
  if (toolbar.parentElement !== toolbarHost) toolbarHost.append(toolbar);
  el('.main-area').classList.toggle('research-reader-editing', researchUI.readerOpen && value);
  const toggle = el<HTMLButtonElement>('[data-action="research-edit-body"]');
  const surface = el('#document-surface');
  if (researchUI.readerOpen) surface.setAttribute('aria-labelledby', 'research-reader-title');
  else surface.removeAttribute('aria-labelledby');
  toggle.setAttribute('aria-pressed', String(value));
  toggle.querySelector('span')!.textContent = value ? t("完成编辑") : t("编辑正文");
  editor.setReadOnly(researchUI.readerOpen && !value);
  if (researchUI.readerOpen && !value && !researchUI.readOnly) {
    editor.cancelPendingActions();
    switchMode('visual');
  }
  updateStatus();
}

function previousResearchStep() {
  return researchReaderHistory.findLast(step => step.tabId !== documents.activeId && documents.tabs.some(tab => tab.id === step.tabId));
}

function captureResearchStep(origin?: HTMLElement): ResearchReaderStep | undefined {
  const tabId = documents.activeId;
  if (!researchUI.readerOpen || !tabId) return;
  const attribute = origin instanceof HTMLAnchorElement ? 'href' : 'data-research-related';
  const value = origin?.getAttribute(attribute);
  const selector = value ? `[${attribute}="${CSS.escape(value)}"]` : '';
  const link = selector && origin ? { selector, index: [...el('#document-surface').querySelectorAll(selector)].indexOf(origin) } : undefined;
  return { tabId, scroll: el('#document-scroll').scrollTop, editing: researchEditing, link };
}

function rememberResearchStep(step?: ResearchReaderStep) {
  if (!step || step.tabId === documents.activeId) return false;
  researchReaderHistory.push(step);
  writingTools?.close();
  return true;
}

function animateResearchDocument(direction: 1 | -1) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const content = el('#editor-workspace');
  const running = content.getAnimations().find(animation => animation.id === 'research-document-switch');
  const opacity = running ? Number(getComputedStyle(content).opacity) : .72;
  running?.cancel();
  content.animate([
    { opacity, transform: `translateX(${3 * direction}px)` },
    { opacity: 1, transform: 'translateX(0)' },
  ], { id: 'research-document-switch', duration: 180, easing: 'cubic-bezier(.22,.72,.28,1)' });
}

async function backResearchReader() {
  if (!researchUI.readerOpen) return;
  if (researchUI.readOnly) {
    if (await researchUI.backSharedRecord()) updateStatus(); else await closeResearchReader();
    return;
  }
  const step = previousResearchStep();
  if (!step) { await closeResearchReader(); return; }
  closePopovers(); writingTools?.close();
  await perform(async () => {
    if (dirty()) await persistDraft();
    documents.activate(step.tabId);
    researchReaderHistory.splice(researchReaderHistory.lastIndexOf(step));
    setResearchEditing(step.editing || dirty());
    animateResearchDocument(-1);
  }, true);
  if (documents.activeId === step.tabId) {
    const link = step.link && el('#document-surface').querySelectorAll<HTMLElement>(step.link.selector)[step.link.index];
    (link || el('#research-reader-title')).focus({ preventScroll: true });
    el('#document-scroll').scrollTo({ top: step.scroll, behavior: 'instant' });
  }
}

async function closeResearchReader() {
  if (!researchUI.readerOpen) return;
  closePopovers(); writingTools?.close();
  await perform(async () => {
    if (dirty()) await persistDraft();
    await researchUI.dismissReader();
    el('#visual-editor').querySelector('[data-research-search-target]')?.removeAttribute('data-research-search-target');
    researchReaderHistory.length = 0;
    setResearchEditing(false);
  }, true);
}

async function showResearch() {
  closePopovers();
  el('[data-action="research"]').setAttribute('aria-pressed', 'true');
  document.body.classList.remove('focus-mode');
  await researchUI.show();
}

function hideResearch() {
  if (!researchUI.visible) return;
  researchUI.hide();
  researchReaderHistory.length = 0;
  el('[data-action="research"]').setAttribute('aria-pressed', 'false');
  setResearchEditing(false);
  document.body.classList.toggle('focus-mode', settings.focus);
}

async function dispatch(action: string, payload?: unknown, origin?: HTMLElement) {
  if (action === 'window-fit') { document.body.classList.toggle('window-fitted', payload === true); return; }
  if (action === 'window-notice') { notify(String(payload)); return; }
  if (action === 'settings-changed' && ready) {
    applySettingsPatch(payload as Partial<Settings>); updateStatus(); documents.refreshSettings(); return;
  }
  if (action === 'close-request' && busy) { closeRequested = true; return; }
  if (action === 'snapshot-warning') { notify(String(payload), true); return; }
  if (!ready) return;
  if (action === 'lifecycle-setting' || action === 'toggle-autosave') {
    // Preserve rapid checkbox changes while the preceding settings write is still pending.
    lifecycleSettingsPending++;
    lifecycleSettingsQueue = lifecycleSettingsQueue.then(async () => {
      const patch = action === 'toggle-autosave' ? { autoSave: !settings.autoSave } : payload as Partial<Settings>;
      await window.meki.updateSettings(patch);
      settings = { ...settings, ...patch }; applySettings(); updateStatus();
    }).catch(error => { documents.refreshSettings(); notify(String(error), true); }).finally(() => { lifecycleSettingsPending--; });
    await lifecycleSettingsQueue; return;
  }
  if (action === 'research-edit-body' && researchUI.readerOpen) {
    if (researchUI.readOnly) return;
    const tab = documents.activeId, editing = !researchEditing;
    if (busy) await whenIdle();
    if (researchUI.readerOpen && documents.activeId === tab && researchEditing !== editing) {
      setResearchEditing(editing);
      if (editing) editor.focus();
    }
    return;
  }
  if (action === 'research-projects') {
    if (busy) await whenIdle();
    closePopovers();
    await researchUI.showProjects().catch(error => notify(String(error), true));
    return;
  }
  if (busy) return;
  if (action === 'install-theme-package' || action === 'remove-theme-package') {
    await perform(async () => {
      const updated = action === 'install-theme-package' ? await window.meki.installThemePackage() : await window.meki.removeThemePackage(settings.theme);
      if (!updated) return;
      settings = { ...settings, theme: updated.theme, installedThemes: updated.installedThemes };
      applySettings();
      notify(action === 'install-theme-package' ? t("已导入并应用主题。") : t("已移除主题。"));
    });
    return;
  }
  if (action === 'research') { await showResearch(); return; }
  if (action === 'research-ai-settings') { await researchUI.modelSettings().catch(error=>notify(String(error),true)); return; }
  if (action === 'research-open-project' || action === 'research-demo' || (action === 'folder' && researchUI.visible)) {
    await openResearchProject(undefined, action === 'research-demo'); return;
  }
  if (researchUI.visible && researchUI.readOnly) {
    if (action === 'refresh') { await researchUI.syncSubscription(true); return; }
    if (action === 'quick-open' || action === 'workspace-search') { el<HTMLButtonElement>('[data-research-search]').click(); return; }
    if (action === 'document-link') {
      const id = researchLinkId(String(payload));
      if (id) await researchUI.openReference(id).catch(error => notify(String(error), true));
      return;
    }
    if (action === 'close-tab' || action === 'close-all') { await closeResearchReader(); return; }
    if (['saveAs','history','snapshots','workspace-operation','reload-document','export'].includes(action) || action.startsWith('export-')) return;
  }
  if (action === 'research-close-reader') { await closeResearchReader(); return; }
  if (action === 'research-reader-back') { await backResearchReader(); return; }
  if (action === 'research-close' || action === 'research-files') {
    await closeResearchReader();
    if (researchUI.readerOpen) return;
    hideResearch();
    if (action === 'research-files') { sidebarRail.setExpanded(true); setSidebarTab('files'); el('#file-filter').focus(); }
    else editor.focus();
    return;
  }
  const formatting = /^(?:edit-|format-)/.test(action);
  if (researchUI.visible && !researchUI.readerOpen && (editorActions.has(action) || formatting || /^export-/.test(action))) return;
  if (!mayEditDocument() && (editActions.has(action) || formatting)) return;
  if (action === 'shortcut-settings') { closePopovers(); await shortcuts?.open(); return; }
  if (action === 'window-menu') { closePopovers(); documents.toggleWindows(); return; }
  if (action === 'autosave-blur') {
    if (!composing && !lifecycleSettingsPending && settings.autoSaveOnBlur && !document.querySelector('dialog[open]')) {
      editor.flush(); if (documents.autosaveDue(true)) await dispatch('autosave', true);
    }
    return;
  }
  if (action === 'snapshots') { closePopovers(); el('#lifecycle-settings').hidden = true; await snapshotDialog.open(); return; }
  if (action === 'organize-attachments') { closePopovers(); await attachmentOrganizer.open(); return; }
  if (action === 'image-hosting') { closePopovers(); imageHostingDialog.open(); return; }
  if (action === 'upload-document-images') { closePopovers(); await imageHostingDialog.uploadDocument(); return; }
  if (action === 'recent-folders') { closePopovers(); await workspaceUI.showFolders(); return; }
  if (action === 'quick-open' || action === 'workspace-search') { closePopovers(); workspaceUI.showPicker(action === 'quick-open' ? 'quick' : 'search'); return; }
  if (action === 'dismiss-external') { documents.active.acknowledged = `${documents.active.status?.state}:${documents.active.status?.revision}`; externalBanner.hidden = true; return; }
  if (action === 'lifecycle-settings') { closePopovers(); documents.toggleSettings(); return; }
  if (/^format-(?:paragraph|h[1-6])$/.test(action)) {
    if (document.querySelector('dialog[open]') || document.activeElement?.matches('input,textarea')) return;
    closePopovers(); editor.format(action.slice(7)); el<HTMLSelectElement>('#heading-format').value = action.slice(7); return;
  }
  if (action.startsWith('edit-')) { formatMenu?.execute(action.slice(5)); return; }
  if (action === 'style' || action === 'export') { const node = el(`#${action}-panel`); const show = node.hidden; closePopovers(); node.hidden = !show; return; }
  closePopovers();
  if (action === 'export-options') { exportDialog.open(); return; }
  if (action === 'export-html' || action === 'export-pdf') { await runExport({ kind: action === 'export-html' ? 'html' : 'pdf' }); return; }
  if (action === 'sidebar') return sidebarRail.toggle();
  if (action === 'focus') { changeSettings({ focus: !settings.focus }); if (settings.focus) notify(t("专注模式 · Ctrl/⌘ Shift F 返回")); return; }
  if (action === 'typewriter') return changeSettings({ typewriter: !settings.typewriter });
  if (action === 'paragraph-focus') return changeSettings({ paragraphFocus: !settings.paragraphFocus });
  if (action === 'spellcheck') return changeSettings({ spellcheck: !settings.spellcheck });
  if (action === 'source') return switchMode(editor.mode === 'visual' ? 'source' : 'visual');
  if (action === 'math') return showMath();
  if (action === 'custom-theme') {
    el<HTMLTextAreaElement>('#custom-css').value = settings.customCss;
    el('#theme-feedback').textContent = '';
    el<HTMLDialogElement>('#theme-dialog').showModal(); return;
  }
  if (action === 'apply-theme' || action === 'reset-theme') {
    const css = action === 'reset-theme' ? '' : el<HTMLTextAreaElement>('#custom-css').value;
    try {
      normalizeCustomCss(css);
      changeSettings({ customCss: css });
      el<HTMLDialogElement>('#theme-dialog').close();
      notify(css ? t("已应用正文 CSS。") : t("已清除正文 CSS。"));
    } catch (error) { el('#theme-feedback').textContent = t("CSS 格式有误：{0}", String(error).replace(/^Error: /, '')); }
    return;
  }
  if (action === 'help') { el<HTMLDialogElement>('#help-dialog').showModal(); return; }
  if (action === 'about') { closePopovers(); aboutDialog?.open(); return; }
  if (action === 'updates') { await updateDialog?.open(); return; }
  if (action === 'image') { await media?.choose(); return; }
  if (action === 'diagram') { editor.insertMarkdown(t("\n```mermaid\nflowchart LR\n  A[开始] --> B[完成]\n```\n")); return; }
  if (action === 'dismiss-recovery') { documents.active.recovered = false; el('#recovery-banner').hidden = true; return; }
  if (action === 'insert-math') {
    const latex = el<HTMLTextAreaElement>('#math-input').value.trim(); if (!latex) { el<HTMLTextAreaElement>('#math-input').focus(); return; }
    const block = el<HTMLSelectElement>('#math-kind').value === 'block'; el<HTMLDialogElement>('#math-dialog').close();
    editor.insertMarkdown(block ? `\n$$\n${latex}\n$$\n` : `$${latex}$`, !block); return;
  }
  if (action === 'find' || action === 'replace') { writingTools?.open(action === 'replace'); return; }
  if (action === 'find-close') { writingTools?.close(); readingEditor().focus(); return; }
  if (action === 'find-next' || action === 'find-prev') { readingEditor().search.navigate(action === 'find-next' ? 1 : -1); return; }
  // Freezing the editor and resolving a link can move the viewport before the new document opens.
  const linkOrigin = action === 'document-link' ? captureResearchStep(origin) : undefined;
  await perform(async () => {
    if (action === 'new-window') { clearTimeout(draftTimer); editor.flush(); await persistDraft(); await window.meki.newWindow(); }
    if (action === 'detach-document') { clearTimeout(draftTimer); await documents.detach(typeof payload === 'string' ? payload : undefined); }
    if (action === 'dock-tab') { clearTimeout(draftTimer); await documents.dock(payload as DockRequest); }
    if (action === 'pane-layout') { clearTimeout(draftTimer); await documents.layout(payload as Parameters<DocumentTabs['layout']>[0]); }
    if (action === 'tile-windows') await window.meki.tileWindows();
    if (action === 'activate-tab') { documents.activate(String(payload)); await persistDraft(); }
    if (action === 'close-tab') { clearTimeout(draftTimer); await documents.close(typeof payload === 'string' ? payload : documents.activeId); }
    if (action === 'close-all') { clearTimeout(draftTimer); await documents.closeAll(); }
    if (action === 'reopen-closed') { clearTimeout(draftTimer); await documents.reopenClosed(); }
    if (action === 'autosave') {
      savingAutomatically = true; updateStatus();
      try { await documents.autosave(payload === true); }
      finally { savingAutomatically = false; }
    }
    if (action === 'auto-snapshots') await documents.autoSnapshots();
    if (action === 'history') await documents.showHistory();
    if (action === 'restore-version') await documents.restoreVersion(payload as { path: string; id: string; tabId: string });
    if (action === 'workspace-operation') await workspaceOperation(payload as WorkspaceRequest);
    if (action === 'workspace-open') await openLocation(payload as OpenLocation);
    if (action === 'open-folder') { if (typeof payload !== 'string') throw new Error(t("无效的最近文件夹路径。")); await openRecentFolder(payload); }
    if (action === 'document-link') {
      const source = current.path;
      if (!source) throw new Error(t("请先保存文稿，再打开相对文件链接。"));
      const location = await window.meki.resolveDocumentLink(String(payload), source);
      if ('evidenceId' in location) await researchUI.openEvidence(location.evidenceId, source, origin);
      else await openLocation(location, true, linkOrigin);
    }
    if (action === 'reload-document' && current.path && await mayReplace()) { const doc = await window.meki.openDocument(current.path); if (doc) await documents.reload(doc); }
    if (action === 'import-document') {
      const imported = await window.meki.importDocument();
      if (imported) {
        await loadDocument({ path: null, name: imported.name, content: imported.content, revision: null });
        documents.active.savedContent = '\u0000'; await persistDraft(); updateStatus();
        notify(imported.warnings.length ? t("已导入为未保存文稿。{0}", imported.warnings.join(' ')) : t("已导入为新 Markdown 文稿，请另存。"), imported.warnings.length > 0);
      }
    }
    if (action === 'import-theme') {
      const theme = await window.meki.importTheme();
      if (theme) {
        normalizeCustomCss(theme.css);
        el<HTMLTextAreaElement>('#custom-css').value = theme.css;
        el('#theme-feedback').textContent = t("已读取 {0}，点击“应用 CSS”保存。", theme.name);
      }
    }
    if (action === 'new') { await loadDocument({ path: null, name: t("未命名.md"), content: '', revision: null }); editor.focus(); }
    if (action === 'open' || action === 'open-path') {
      const doc = await window.meki.openDocument(typeof payload === 'string' ? payload : undefined);
      if (doc) {
        try { await loadDocument(doc); editor.focus(); }
        catch (error) { if (doc.path) await window.meki.releaseDocument(doc.path); throw error; }
      }
    }
    if (action === 'save' || action === 'saveAs') await save(action === 'saveAs');
    if (action === 'folder' || action === 'refresh') {
      const result = action === 'folder' ? await window.meki.chooseFolder() : await window.meki.refreshWorkspace();
      if (result) {
        if (action === 'folder' && workspace?.root !== result.root) hideResearch();
        workspace = result; setSidebarTab('files'); renderFiles(); await researchUI.refresh();
      }
    }
    if (action === 'close-request') {
      clearTimeout(draftTimer);
      try {
        await persistDraft();
        if (await documents.closeAll(true)) { if (!await window.meki.allowClose()) await persistDraft(); }
        else await window.meki.cancelClose();
      } catch (error) { await window.meki.cancelClose(); throw error; }
    }
  }, ['dock-tab', 'new', 'new-window', 'detach-document', 'open', 'open-path', 'close-request', 'close-tab', 'close-all', 'reopen-closed', 'activate-tab', 'restore-version', 'import-document', 'workspace-open', 'workspace-operation', 'document-link', 'reload-document'].includes(action));
  if (['dock-tab', 'activate-tab', 'close-tab', 'reopen-closed'].includes(action) || (action === 'pane-layout' && document.activeElement === document.body)) editor.focus();
}
function setSidebarTab(tab: string) {
  el('#files-panel').hidden = tab !== 'files'; el('#outline-panel').hidden = tab !== 'outline';
  document.querySelectorAll<HTMLElement>('[data-tab]').forEach(button => { const active = button.dataset.tab === tab; button.classList.toggle('active', active); button.setAttribute('aria-selected', String(active)); });
}
document.addEventListener('click', event => {
  const target = event.target as HTMLElement;
  const preview = target.closest<HTMLElement>('.milkdown-code-block .preview');
  if (preview && !busy && mayEditDocument()) {
    const block = preview.closest('.milkdown-code-block')!;
    if (block.querySelector('.codemirror-host.hidden')) {
      block.querySelector<HTMLButtonElement>('.preview-toggle-button')?.click();
      requestAnimationFrame(() => block.querySelector<HTMLElement>('.cm-content')?.focus());
    }
  }
  const action = target.closest<HTMLElement>('[data-action]');
  if (action) { void dispatch(action.dataset.action!); return; }
  const step = target.closest<HTMLButtonElement>('[data-peek-step]');
  if (step && !busy) { researchUI.stepReader(Number(step.dataset.peekStep)); return; }
  const related = target.closest<HTMLButtonElement>('[data-research-related]');
  if (related && ready && !busy) {
    void dispatch('document-link', `mekir:${related.dataset.researchRelated}`, related); return;
  }
  const format = target.closest<HTMLElement>('[data-format]'); if (format && ready && !busy && mayEditDocument()) { editor.format(format.dataset.format!); return; }
  const mode = target.closest<HTMLElement>('[data-mode]'); if (mode && ready && !busy && mayEditDocument()) { switchMode(mode.dataset.mode as 'visual' | 'source'); return; }
  const tab = target.closest<HTMLElement>('[data-tab]'); if (tab) { sidebarRail.setExpanded(true); setSidebarTab(tab.dataset.tab!); return; }
  const theme = target.closest<HTMLButtonElement>('#theme-choices button[data-theme]');
  if (theme) { if (ready && !busy) changeSettings({ theme: theme.dataset.theme! }); return; }
  const file = target.closest<HTMLElement>('[data-file]'); if (file) { void dispatch('open-path', file.dataset.file); return; }
  const example = target.closest<HTMLElement>('[data-math-example]'); if (example) { el<HTMLTextAreaElement>('#math-input').value = example.dataset.mathExample!; updateMathPreview(); return; }
  const link = target.closest<HTMLAnchorElement>('.editor-host a[href]'); if (link) {
    event.preventDefault();
    const href = link.getAttribute('href') || '';
    if (href.startsWith('#')) {
      try { [...el('#visual-editor').querySelectorAll<HTMLElement>('[id]')].find(node => node.id === href.slice(1) || node.id === decodeURIComponent(href.slice(1)))?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch { /* Ignore a malformed anchor. */ }
    } else if (event.ctrlKey || event.metaKey || (researchUI.readerOpen && !researchEditing)) {
      if (/^(https?:|mailto:)/i.test(href)) void window.meki.openExternal(href).catch(error => notify(String(error), true));
      else void dispatch('document-link', href, link);
    }
    return;
  }
  if (!target.closest('.popover')) closePopovers();
});
document.querySelector('.format-actions')!.addEventListener('mousedown', event => { if ((event.target as HTMLElement).closest('button')) event.preventDefault(); });
el<HTMLSelectElement>('#ui-language').addEventListener('change', async event => {
  const select = event.target as HTMLSelectElement, locale = select.value;
  if (!isLocale(locale)) return;
  select.disabled = true;
  try { settings = await window.meki.updateSettings({ locale }); }
  catch (error) { notify(String(error), true); }
  finally { select.disabled = false; applySettings(); }
});
el<HTMLSelectElement>('#math-numbering').addEventListener('change', event => changeSettings({ mathNumbering: (event.target as HTMLSelectElement).value as Settings['mathNumbering'] }));
el<HTMLInputElement>('#math-physics').addEventListener('change', event => changeSettings({ mathPhysics: (event.target as HTMLInputElement).checked }));
el<HTMLSelectElement>('#line-width').addEventListener('change', event => changeSettings({ lineWidth: Number((event.target as HTMLSelectElement).value) }));
el<HTMLInputElement>('#unlimited-width').addEventListener('change', event => changeSettings({ unlimitedWidth: (event.target as HTMLInputElement).checked }));
el<HTMLSelectElement>('#heading-format').addEventListener('change', event => { if (mayEditDocument()) editor.format((event.target as HTMLSelectElement).value); });
el('#math-input').addEventListener('input', updateMathPreview);
el('#math-kind').addEventListener('change', updateMathPreview);
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || document.querySelector('dialog[open], select:open')) return;
  const hadPopover = Boolean(document.querySelector('.popover:not([hidden])'));
  closePopovers();
  if (!hadPopover && researchUI.closeEvidence()) { event.preventDefault(); }
  else if (!el('#find-panel').hidden) { writingTools?.close(); readingEditor().focus(); }
  else if (!hadPopover && researchUI.readerOpen && !researchEditing && !busy) {
    event.preventDefault();
    void backResearchReader();
  }
}, true);

async function start() {
  if (!window.meki) throw new Error(t("请通过 {0} 桌面应用打开编辑器（npm start）。", productName));
  const boot: BootState = await window.meki.boot();
  if (boot.updatesAvailable) updateDialog = new UpdateDialog(async () => {
    await perform(async () => {
      try { if (await documents.closeAll(true)) await window.meki.applyUpdate(); }
      finally { await persistDraft(); }
    }, true, true);
  });
  platform = boot.platform;
  el('[data-action="updates"]').hidden = !boot.updatesAvailable;
  aboutDialog = new AboutDialog(boot.version, updateDialog ? () => updateDialog!.open() : undefined);
  document.body.classList.add(`platform-${boot.platform}`);
  installWindowChrome(boot.platform, boot.windowFitted, notify);
  settings = boot.settings; workspace = boot.workspace; recentFiles = boot.recentFiles; applySettings();
  panes = new PaneWorkspace({ settings: () => settings, blocked: () => busy || !ready || composing || !!document.querySelector('dialog[open]'),
    changed: (tab, content) => {
      if (tab.document.content === content) return;
      if (tab === documents.active) changed(content);
      else { tab.document.content = content; tab.editedAt = Date.now(); scheduleDraft(); }
    },
    selected: selected => {
      const previous = editor; editor = selected;
      editor.setReadOnly(researchUI.readerOpen && !researchEditing);
      writingTools?.switchEditor(previous);
    }, created: connectEditor,
    activate: id => { documents.activate(id); void persistDraft().catch(error => notify(String(error), true)); },
    dispatch: (command, payload) => { void dispatch(command, payload); }, notify });
  if (boot.session?.documents.length) {
    await documents.restore(boot.session, boot.transferred);
    if (boot.session.recovered) notify(t("已恢复上次会话的未保存文稿"));
    if (boot.initialDoc) await loadDocument(boot.initialDoc);
  } else if (boot.recovery) { await loadDocument(boot.recovery, true); notify(t("已恢复上次的未保存草稿")); }
  else await loadDocument(boot.initialDoc || current);
  ready = true;
  writingTools = new WritingTools(readingEditor, changeSettings, () => busy || !ready);
  writingTools.apply(settings);
  installDiagramActions(notify);
  installMathCopyActions(() => settings, notify, () => busy);
  media = new MediaController(() => editor, { current: () => current, documentId: () => documentId, blocked: () => busy || !ready || !mayEditDocument(), autoUpload: () => settings.imageAutoUpload, upload: images => imageHostingDialog.uploadNew(images), save: () => save(), run: task => perform(task, true), notify });
  outline = new OutlinePanel(() => editor, () => busy || !ready);
  outline.apply(settings);
  formatMenu = new FormatMenu(() => editor, { blocked: () => busy || !ready || !mayEditDocument(), notify, settings: () => settings, changeSettings });
  formatMenu.apply(settings);
  shortcuts = new Shortcuts({ settings: () => settings, platform: () => platform, blocked: () => busy || !ready,
    dispatch: command => { void dispatch(command); }, save: async input => { settings = await window.meki.updateShortcut(input); applySettings(); } });
  for (const view of panes.views.values()) view.cleanup = connectEditor(view.editor, view.visual);
  applySettings(); updateStatus(); renderOutline(); renderFiles();
  if (boot.startInProject) {
    el('[data-action="research"]').setAttribute('aria-pressed', 'true');
    document.body.classList.remove('focus-mode');
    await researchUI.restoreProject();
  }
  window.meki.onCommand((command, payload) => { if (shortcuts?.allowsNative(command)) void dispatch(command, payload); });
  el('#shell').dataset.ready = 'true';
  setInterval(() => { void synchronizeWorkspace().catch(() => {}); }, 2500);
  setInterval(() => {
    if (busy || composing || lifecycleSettingsPending || document.querySelector('dialog[open]')) return;
    editor.flush();
    if (documents.snapshotsDue()) void dispatch('auto-snapshots');
    else if (documents.autosaveDue()) void dispatch('autosave');
  }, 1000);
  el('#editor-workspace').addEventListener('compositionstart', () => { composing = true; });
  el('#editor-workspace').addEventListener('compositionend', () => { composing = false; documents.touched(); });
  window.addEventListener('focus', () => { void synchronizeWorkspace().catch(() => {}); });
  if (boot.recovery && boot.initialDoc?.path) void dispatch('open-path', boot.initialDoc.path);
}
void start().catch(error => { if (el('#loading')) el('#loading').textContent = t("启动失败：{0}", error); notify(String(error), true); });
