import { App, ButtonComponent, Component, DropdownComponent, MarkdownView, Menu, Notice, TFile } from 'obsidian';
import type MoonReaderSyncPlugin from '../main';
import type { BookItem } from '../utils/notes';
import { formatCursorInsertion, hasAnnotation, mergeNote, orderedNotes, renderNoteBatch } from '../utils/notes';
import { createTargetNote, FileSuggestModal, toNewNotePath, type NoteSuggestion } from './fileSuggestModal';
import { NotePreview, TemplateBuilderUI, templateError } from './templateBuilder';
import { sortPreference } from './sortPreference';
import { t, errorMessage, UserError } from '../i18n';

type ImportAction = 'cursor' | 'append' | 'overwrite';

// The import controls live inside the library; choosing a book never opens another modal.
export class ImportPanel extends Component {
    private template: string;
    private templateDirty = false;
    private target: TFile | null;
    private targetPath: string;
    private createdFor: Pick<BookItem, 'fileHref' | 'bookName'> | null = null;
    private outputCount = 0;
    private cacheHint!: HTMLElement;
    private originalFile: TFile | null;
    private action: ImportAction;
    private book: BookItem | null = null;
    private initialEditorText: string | null;
    private initialCursor: { line: number; ch: number } | null;
    private preview!: NotePreview;
    private body!: HTMLElement;
    private allNotes: BookItem['notes'] = [];
    private annotated: BookItem['notes'] = [];
    private onlyAnnotated = false;
    private get notes() { return this.onlyAnnotated ? this.annotated : this.allNotes; }
    private scope!: HTMLElement;
    private allButton!: ButtonComponent;
    private annotatedButton!: ButtonComponent;
    private expanded = false;
    private toggle!: ButtonComponent;
    private heading!: HTMLElement;
    private orderSaving = false;
    private previewReady = false;
    private previewRevision = 0;
    private renderTimer?: number;
    private lastOrder?: string;
    private previewStatus!: HTMLElement;
    private previewMore!: HTMLElement;
    private previewMoreText!: HTMLElement;
    private previewMoreButton!: ButtonComponent;
    private templateToggle!: ButtonComponent;
    private templateEditor!: HTMLTextAreaElement;
    private templateReset!: ButtonComponent;
    private templateSave!: ButtonComponent;
    private savingTemplate = false;
    private templateStatus!: HTMLElement;
    private meta!: HTMLElement;
    private warning!: HTMLElement;
    private status!: HTMLElement;
    private targetLabel!: HTMLElement;
    private actions!: HTMLElement;
    private confirmation!: HTMLElement;
    private templateDetails!: HTMLElement;
    private primary!: ButtonComponent;
    private modeButton!: ButtonComponent;
    private recovery!: ButtonComponent;
    private menu: Menu | null = null;
    private active = false;
    private operation: 'create' | 'write' | null = null;
    get busy() { return this.operation !== null; }
    private completed = false;
    private repeatConfirmation = false;
    private previousMode: ImportAction = 'append';
    private replacement: { path: string; content?: string } | null = null;

    constructor(private app: App, private plugin: MoonReaderSyncPlugin, private content: HTMLElement,
        private footer: HTMLElement, private view: MarkdownView | null, private done: () => void,
        private changed: () => void) {
        super();
        this.template = plugin.settings.noteTemplate;
        this.originalFile = this.target = view?.file || null;
        this.targetPath = this.target?.path ?? '';
        this.action = this.target && plugin.settings.insertAction !== 'append' ? 'cursor' : 'append';
        this.initialEditorText = view?.editor.getValue() ?? null;
        this.initialCursor = view?.editor.getCursor('head') ?? null;
    }
    onload() {
        this.active = true;
        const toolbar = this.content.createDiv({ cls: 'moonreader-preview-toolbar' });
        this.heading = toolbar.createEl('h3', { cls: 'moonreader-book-title' });
        const range = toolbar.createDiv({ cls: 'moonreader-preview-range' });
        this.scope = range.createDiv({ cls: 'moonreader-scope', attr: { role: 'group', 'aria-label': t('导入范围', 'Import scope') } });
        this.allButton = new ButtonComponent(this.scope).onClick(() => this.setScope(false));
        this.annotatedButton = new ButtonComponent(this.scope)
            .setTooltip(t('只导入写过批注的条目，保留对应高亮', 'Only include entries with a personal note, keeping the associated highlights'))
            .onClick(() => this.setScope(true));
        this.meta = range.createDiv({ cls: 'moonreader-meta' });
        const controls = toolbar.createDiv({ cls: 'moonreader-preview-controls' });
        const orderLabel = controls.createEl('label');
        orderLabel.createSpan({ text: t('笔记顺序 ', 'Note order ') });
        const dropdown = new DropdownComponent(orderLabel);
        dropdown.selectEl.setAttribute('aria-label', t('笔记排序', 'Note order'));
        this.toggle = new ButtonComponent(range).onClick(() => {
            this.expanded = !this.expanded; this.updatePreview(false);
        });
        this.previewStatus = range.createSpan({ cls: 'moonreader-meta moonreader-preview-status', attr: { role: 'status' } });
        this.templateToggle = new ButtonComponent(controls).setButtonText(t('调整模板', 'Adjust template')).onClick(() => {
            this.showTemplate(!!this.templateDetails.hidden);
        });
        this.templateToggle.buttonEl.setAttribute('aria-expanded', 'false');
        const sortFeedback = toolbar.createDiv({ cls: 'moonreader-meta moonreader-sort-feedback', attr: { role: 'status' } });
        this.body = this.content.createDiv({ cls: 'moonreader-reading-body', attr: { tabindex: '-1', 'aria-label': t('笔记预览', 'Note preview') } });
        this.warning = this.body.createDiv({ cls: 'moonreader-warning' });
        this.templateDetails = this.body.createDiv({ cls: 'moonreader-template-details' });
        this.templateDetails.hidden = true;
        const editorContainer = this.templateDetails;
        this.templateEditor = TemplateBuilderUI.build(editorContainer, this.template, value => {
            this.template = value;
            this.templateDirty = value !== this.plugin.settings.noteTemplate;
            this.templateStatus.setText('');
            this.updateTemplateState();
            this.updatePreview(true, this.expanded);
        });
        const templateActions = editorContainer.createDiv({ cls: 'moonreader-template-actions' });
        this.templateReset = new ButtonComponent(templateActions).setButtonText(t('恢复默认模板', 'Reset to default')).onClick(() => {
            if (this.busy) return;
            this.template = this.plugin.settings.noteTemplate;
            this.templateDirty = false;
            this.templateEditor.value = this.template;
            this.templateStatus.setText(t('已恢复为默认模板。', 'Reset to default template.'));
            this.updateTemplateState();
            this.updatePreview(true, false);
        });
        this.templateSave = new ButtonComponent(templateActions).setButtonText(t('保存为默认模板', 'Save as default template')).onClick(async () => {
            if (this.busy || this.savingTemplate) return;
            try {
                const issue = templateError(this.template);
                if (issue) throw new UserError(issue);
                this.savingTemplate = true;
                this.updateTemplateState();
                this.templateStatus.setText(t('正在保存…', 'Saving…'));
                await this.plugin.updateSettings({ noteTemplate: this.template });
                this.plugin.notify();
                if (this.active) {
                    this.templateDirty = this.template !== this.plugin.settings.noteTemplate;
                    this.templateStatus.setText(this.templateDirty ? t('后续修改尚未保存。', 'Later edits are unsaved.') : t('默认模板已保存。', 'Default template saved.'));
                }
            } catch (error) { if (this.active) this.templateStatus.setText(errorMessage(error)); }
            finally { this.savingTemplate = false; if (this.active) this.updateTemplateState(); }
        });
        this.templateStatus = editorContainer.createDiv({ cls: 'moonreader-meta moonreader-template-status', attr: { role: 'status', 'aria-live': 'polite' } });
        this.updateTemplateState();
        this.preview = this.addChild(new NotePreview(this.app, this.body.createDiv({ cls: 'moonreader-preview moonreader-book-preview' })));
        this.previewMore = this.body.createDiv({ cls: 'moonreader-preview-more' });
        this.previewMoreText = this.previewMore.createSpan({ cls: 'moonreader-meta' });
        this.previewMoreButton = new ButtonComponent(this.previewMore).onClick(() => {
            this.expanded = true;
            this.updatePreview(false);
        });
        this.previewMore.hidden = true;
        this.cacheHint = this.footer.createDiv({ cls: 'moonreader-meta', attr: { role: 'status' } });
        this.cacheHint.hidden = true;
        const feedback = this.footer.createDiv({ cls: 'moonreader-import-feedback' });
        this.status = feedback.createDiv({ cls: 'moonreader-status', attr: { role: 'status', 'aria-live': 'polite' } });
        this.recovery = new ButtonComponent(feedback).setButtonText(t('改为文末追加', 'Use append instead')).onClick(() => this.setAction('append'));
        this.recovery.buttonEl.hidden = true;
        this.confirmation = this.footer.createDiv({ cls: 'moonreader-confirmation' });
        this.confirmation.hidden = true;
        const actions = this.footer.createDiv({ cls: 'moonreader-import-actions' });
        this.actions = actions;
        const destination = actions.createDiv({ cls: 'moonreader-destination' });
        destination.createSpan({ text: t('写入到', 'Write to'), cls: 'moonreader-meta' });
        this.targetLabel = new ButtonComponent(destination).onClick(() => this.chooseTarget()).buttonEl;
        this.modeButton = new ButtonComponent(actions).setTooltip(t('写入方式', 'Import mode')).onClick(() => this.openMenu());
        this.modeButton.buttonEl.setAttribute('aria-haspopup', 'menu');
        this.primary = new ButtonComponent(actions).setCta().onClick(() => this.activatePrimary());
        this.primary.buttonEl.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
        sortPreference(this.plugin, this, dropdown, 'note', sortFeedback, saving => {
            this.orderSaving = saving;
            if (this.active) this.updateButton();
        });
    }
    setBook(book: BookItem | null, preserveFeedback = false) {
        if (this.busy) return;
        const sameBook = this.book === book;
        if (this.book?.fileHref !== book?.fileHref) {
            this.onlyAnnotated = false;
            this.expanded = false;
            if (this.body) this.body.scrollTop = 0;
        }
        this.book = book;
        this.updateCacheHint();
        const refreshPreview = !sameBook || this.lastOrder !== this.plugin.settings.noteOrder;
        this.lastOrder = this.plugin.settings.noteOrder;
        if (refreshPreview) {
            this.allNotes = book ? orderedNotes(book.notes, this.plugin.settings.noteOrder) : [];
            this.annotated = this.allNotes.filter(hasAnnotation);
            this.updateScope();
        }
        if (!sameBook) {
            this.replacement = null;
            if (!preserveFeedback || this.action === 'overwrite') this.clearFeedback();
            if (this.action === 'overwrite') this.action = 'append';
            this.recovery.buttonEl.hidden = true;
            this.confirmation.empty(); this.confirmation.hidden = true; this.repeatConfirmation = false;
        }
        this.heading.setText(book?.bookName || t('阅读笔记', 'Reading notes'));
        this.heading.title = book?.bookName || '';
        this.updateWarning();
        if (refreshPreview) this.updatePreview();
        this.updateDestination(); this.updateButton();
    }
    updateCacheHint() {
        const hidden = !this.book || !this.plugin.syncing || this.busy;
        if (this.cacheHint.hidden === hidden) return;
        this.cacheHint.hidden = hidden;
        this.cacheHint.setText(hidden ? '' : t('正在刷新，当前导入使用本地缓存。', 'Refreshing. Import uses the local cache.'));
    }
    private setScope(onlyAnnotated: boolean) {
        if (this.busy || this.onlyAnnotated === onlyAnnotated) return;
        this.onlyAnnotated = onlyAnnotated;
        this.expanded = false;
        this.body.scrollTop = 0;
        this.updateScope();
        // Any prior confirmation covered a different set of notes.
        this.setAction(this.action === 'overwrite' ? this.previousMode : this.action);
        this.updatePreview();
    }
    private updateScope() {
        this.scope.hidden = !this.onlyAnnotated && (!this.annotated.length || this.annotated.length === this.allNotes.length);
        this.allButton.setButtonText(t('全部 ', 'All ') + this.allNotes.length);
        this.annotatedButton.setButtonText(t('仅含批注 ', 'Annotated ') + this.annotated.length);
        this.allButton.buttonEl.setAttribute('aria-pressed', String(!this.onlyAnnotated));
        this.annotatedButton.buttonEl.setAttribute('aria-pressed', String(this.onlyAnnotated));
    }
    syncDefaultTemplate() {
        if (!this.active || this.busy) return;
        const latest = this.plugin.settings.noteTemplate;
        if (!this.templateDirty && !this.savingTemplate && this.template !== latest) {
            this.template = latest;
            this.templateEditor.value = latest;
            this.templateStatus.setText('');
            this.updateTemplateState();
            this.updatePreview(true, false);
            return;
        }
        this.templateDirty = this.template !== latest;
        this.updateTemplateState();
    }
    private updateTemplateState() {
        const modified = this.templateDirty && this.template !== this.plugin.settings.noteTemplate;
        const open = !this.templateDetails.hidden;
        const base = open ? t('收起模板', 'Hide template') : t('调整模板', 'Adjust template');
        this.templateToggle.setButtonText(modified ? base + t(' · 未保存', ' · modified') : base);
        this.templateToggle.buttonEl.dataset.dirty = String(modified);
        this.templateToggle.buttonEl.dataset.open = String(open);
        this.templateReset.setDisabled(this.busy || this.savingTemplate || !modified);
        this.templateSave.setDisabled(this.busy || this.savingTemplate);
    }
    private showTemplate(open: boolean) {
        this.templateDetails.hidden = !open;
        this.templateToggle.buttonEl.setAttribute('aria-expanded', String(open));
        this.updateTemplateState();
        if (open) {
            if (this.body) this.body.scrollTop = 0;
            this.templateEditor.focus({ preventScroll: true });
        } else this.templateToggle.buttonEl.focus();
    }
    private updatePreview(contentChanged = true, debounce = false) {
        window.clearTimeout(this.renderTimer);
        const revision = ++this.previewRevision;
        if (contentChanged) {
            this.previewReady = false;
            if (!this.confirmation.hidden) {
                const replacing = this.action === 'overwrite';
                this.setAction(replacing ? this.previousMode : this.action);
                if (replacing) this.status.setText(t('模板或顺序已更改。如需替换正文，请重新选择替换。', 'Template or order changed. Choose Replace body again to replace the content.'));
            }
        }
        const issue = templateError(this.template);
        this.previewStatus.setText(issue || t('正在更新预览…', 'Updating preview…'));
        const render = async () => {
            this.renderTimer = undefined;
            const { text, count, visibleCount } = issue ? { text: '', count: 0, visibleCount: 0 } :
                renderNoteBatch(this.notes, this.template, this.expanded ? Infinity : 3);
            this.outputCount = count;
            const skipped = this.notes.length - count;
            const summary = count ? t('预览 ', 'Preview ') + visibleCount + ' / ' + count + t(' 条', count === 1 ? ' note' : ' notes') :
                this.notes.length ? '' : this.onlyAnnotated ? t('没有批注，可切回「全部」', 'No annotations. Select All to see highlights.') : t('本书暂无笔记', 'No notes in this book');
            this.meta.setText(summary + (count && skipped ? t(' · 模板跳过 ', ' · Skipped by template: ') + skipped : ''));
            this.meta.title = this.lastOrder?.startsWith('chapter') ? t('按章节与书内位置排序；旧缓存沿用备份顺序', 'Sorted by chapter and reading position; legacy cache uses backup order') : '';
            this.toggle.buttonEl.hidden = count <= 3;
            this.toggle.setButtonText(this.expanded ? t('收起至前 3 条', 'Show first 3') : t('查看全部', 'Preview all'));
            this.toggle.buttonEl.setAttribute('aria-expanded', String(this.expanded));
            const remaining = count - visibleCount;
            this.previewMore.hidden = remaining <= 0;
            if (remaining > 0) {
                this.previewMoreText.setText(t(`还有 ${remaining} 条未展开`, `${remaining} more ${remaining === 1 ? 'note' : 'notes'} not shown`));
                this.previewMoreButton.setButtonText(t(`展开全部 ${count} 条`, `Show all ${count} notes`));
            }
            this.updateButton();
            const ready = await this.preview.render(text, this.targetPath);
            if (!this.active || revision !== this.previewRevision) return;
            this.previewReady = ready && count > 0;
            this.previewStatus.setText(issue || (!count && this.notes.length ? t('模板生成了空内容，请调整模板。', 'The template produced empty content. Adjust the template.') : ''));
            this.updateButton();
            if (!this.primary.buttonEl.disabled && this.body.ownerDocument.activeElement === this.body) this.primary.buttonEl.focus();
        };
        if (debounce && !issue) {
            this.renderTimer = window.setTimeout(() => void render(), 180);
            this.updateButton();
        } else void render();
    }
    private clearFeedback() { this.status.setText(''); this.recovery.buttonEl.hidden = true; }
    private importKey(): string { return JSON.stringify([this.plugin.cache.source, this.book?.fileHref, this.targetPath]); }
    private get bookTargetWarning(): string {
        if (!this.book || !this.createdFor || this.book.fileHref === this.createdFor.fileHref) return '';
        return t('此笔记是为「' + this.createdFor.bookName + '」新建的，请核对目标。', 'This note was created for “' + this.createdFor.bookName + '”. Check the destination.');
    }
    private updateWarning() {
        const repeat = this.book && this.target && this.action !== 'overwrite' && this.plugin.sessionImports.has(this.importKey());
        this.warning.setText([this.book?.syncError || '', this.bookTargetWarning, repeat ? t('本次会话已向此笔记导入过这本书。再次导入可能产生重复内容。', 'This book was already imported into this note during this session. Importing again may duplicate content.') : ''].filter(Boolean).join(' '));
    }
    private updateDestination() {
        this.targetLabel.setText(this.target ? this.targetPath : t('尚未选择目标笔记', 'No target note selected'));
        this.targetLabel.title = this.targetPath;
        this.targetLabel.setAttribute('aria-label', this.target ? t('写入 ', 'Write to ') + this.targetPath : t('尚未选择目标笔记', 'No target note selected'));
        this.modeButton.setButtonText((this.action === 'cursor' ? t('光标处插入', 'At cursor') : this.action === 'append' ? t('文末追加', 'Append to end') : t('替换正文', 'Replace body')) + ' ▾');
    }
    private get writeBlocked() {
        return !this.active || this.busy || this.completed || this.orderSaving || !this.previewReady ||
            !this.outputCount || !this.template.trim() || (this.action === 'overwrite' && this.replacement?.content === undefined);
    }
    private primaryLabel(): string {
        if (this.operation === 'create') return t('正在新建…', 'Creating…');
        if (this.operation === 'write') return t('正在写入…', 'Writing…');
        if (!this.target) return t('选择笔记', 'Choose note');
        const count = this.outputCount;
        if (this.onlyAnnotated || count !== this.notes.length) {
            const verb = this.action === 'cursor' ? t('插入 ', 'Insert ') : this.action === 'append' ? t('追加 ', 'Append ') : t('替换 ', 'Replace ');
            const unit = this.onlyAnnotated ? t(' 条含批注笔记', count === 1 ? ' annotated note' : ' annotated notes') : t(' 条', count === 1 ? ' note' : ' notes');
            return verb + count + unit;
        }
        const verb = this.action === 'cursor' ? t('插入全部 ', 'Insert all ') :
            this.action === 'append' ? t('追加全部 ', 'Append all ') : t('替换全部 ', 'Replace all ');
        return verb + count + t(' 条', count === 1 ? ' note' : ' notes');
    }
    private updateButton() {
        this.primary.setButtonText(this.primaryLabel());
        this.actions.hidden = !this.confirmation.hidden;
        this.primary.setDisabled(this.writeBlocked || this.action === 'overwrite' || this.repeatConfirmation);
        this.modeButton.setDisabled(this.busy || !this.outputCount || this.renderTimer !== undefined);
        const confirm = this.confirmation.querySelector<HTMLButtonElement>('.mod-cta');
        if (confirm) confirm.disabled = this.writeBlocked;
    }
    activatePrimary() {
        if (this.primary.buttonEl.disabled || !this.confirmation.hidden) return;
        if (!this.target) this.chooseTarget(); else void this.submit();
    }
    focusPrimary() {
        if (this.confirmation.hidden && this.primary.buttonEl.disabled) this.body.focus();
        else if (this.confirmation.hidden) this.primary.buttonEl.focus();
        else this.confirmation.querySelector('button')?.focus();
    }
    private scopeSummary() {
        const scope = this.outputCount !== this.notes.length ? t('实际写入 ', 'Writing ') : this.onlyAnnotated ? t('仅含批注 ', 'Annotated ') : t('全部 ', 'All ');
        return (this.bookTargetWarning ? this.bookTargetWarning + ' ' : '') + scope + this.outputCount + t(' 条', this.outputCount === 1 ? ' note' : ' notes') + ' · ';
    }
    private addConfirmButton(label: string, replace: boolean) {
        const confirm = new ButtonComponent(this.confirmation).setCta().setButtonText(label);
        if (replace) confirm.buttonEl.addClass('mod-warning');
        confirm.onClick(() => {
            // A click queued on a detached button must not authorize a later confirmation.
            if (this.confirmation.contains(confirm.buttonEl)) void this.submit(replace, !replace);
        });
    }
    private setAction(action: ImportAction) {
        if (this.busy) return;
        if (this.action !== 'overwrite') this.previousMode = this.action;
        this.replacement = null;
        this.action = action;
        this.clearFeedback(); this.confirmation.hidden = true; this.confirmation.empty(); this.repeatConfirmation = false;
        // A fresh replacement explicitly presents the current path for review, even after a rename.
        if (action === 'overwrite' && this.target && this.target.path !== this.targetPath) {
            this.targetPath = this.target.path;
            this.updatePreview();
        }
        this.updateWarning();
        this.updateDestination(); this.updateButton();
        if (action === 'overwrite' && this.target && this.book) {
            this.confirmation.hidden = false;
            this.confirmation.createEl('p', { text: this.scopeSummary() + t('将替换 ', 'Replace the body of ') + this.targetPath + t(' 的正文，保留 YAML 属性。', ', preserving YAML properties.') });
            new ButtonComponent(this.confirmation).setButtonText(t('取消', 'Cancel')).onClick(() => this.dismissSecondary());
            this.addConfirmButton(t('确认替换', 'Confirm replacement'), true);
            this.updateButton(); this.focusPrimary();
            void this.prepareReplacement(this.target);
        }
    }
    private async prepareReplacement(file: TFile) {
        // A cancelled dialog's read must never arm a newer confirmation, even for the same file.
        const snapshot = { path: this.targetPath };
        this.replacement = snapshot;
        this.status.setText(t('正在读取目标笔记…', 'Reading the target note…'));
        try {
            const content = await this.app.vault.read(file);
            if (!this.active || this.replacement !== snapshot) return;
            this.replacement = { ...snapshot, content };
            this.status.setText('');
            this.updateButton();
        } catch {
            if (this.active && this.replacement === snapshot) {
                this.status.setText(t('无法读取目标笔记，请取消后检查文件并重新选择。', 'Cannot read the target note. Cancel, check the file and select it again.'));
            }
        }
    }
    private isSelectedTarget(target: TFile): boolean {
        // Obsidian updates TFile.path in place on a rename. Compare against the displayed path.
        return target.path === this.targetPath && this.app.vault.getAbstractFileByPath(this.targetPath) === target;
    }
    private checkTarget(target: TFile) {
        if (!this.isSelectedTarget(target)) throw new UserError(t('目标笔记已移动、改名或删除，请重新选择。', 'The target note was moved, renamed or deleted. Select it again.'));
    }
    private checkReplacement(target: TFile, content?: string) {
        const snapshot = this.replacement;
        if (snapshot?.path === this.targetPath && this.isSelectedTarget(target) &&
            (content === undefined || snapshot.content === content)) return;
        this.replacement = null;
        throw new UserError(t('目标笔记已变化，未替换正文。请取消后重新选择替换。', 'Target note changed. Nothing was replaced. Cancel and choose Replace body again.'));
    }
    private openMenu() {
        if (this.busy) return;
        this.menu?.hide();
        const menu = this.menu = new Menu();
        menu.addItem(item => item.setTitle(t('插入光标处', 'Insert at cursor')).setIcon('text-cursor-input').setChecked(this.action === 'cursor')
            .setDisabled(!this.target || this.target !== this.originalFile || this.view?.file !== this.originalFile).onClick(() => this.setAction('cursor')));
        menu.addItem(item => item.setTitle(t('追加到文末', 'Append to end')).setIcon('text-cursor').setChecked(this.action === 'append').onClick(() => this.setAction('append')));
        menu.addSeparator();
        menu.addItem(item => item.setTitle(t('替换正文…', 'Replace body…')).setIcon('replace').setDisabled(!this.target).onClick(() => this.setAction('overwrite')));
        const rect = this.modeButton.buttonEl.getBoundingClientRect();
        menu.showAtPosition({ x: rect.left, y: rect.bottom });
    }
    private chooseTarget() {
        if (this.busy) return;
        const suggestedBook = this.book;
        new FileSuggestModal(this.app, item => { void this.selectTarget(item, suggestedBook); },
            () => { if (this.active) this.focusPrimary(); }, this.book?.bookName || '').open();
    }
    private async selectTarget(item: NoteSuggestion, suggestedBook: BookItem | null) {
        if (!this.active || this.busy) return;
        if (item.kind === 'existing') this.target = item.file;
        else {
            this.setOperation('create');
            try {
                this.target = await createTargetNote(this.app, item.path);
            } catch (error) {
                new Notice(errorMessage(error));
                return;
            } finally {
                this.setOperation(null);
            }
        }
        if (!this.active) return;
        this.targetPath = item.kind === 'existing' ? item.file.path : item.path;
        this.createdFor = item.kind === 'create' && suggestedBook && item.path === toNewNotePath(suggestedBook.bookName)
            ? { fileHref: suggestedBook.fileHref, bookName: suggestedBook.bookName } : null;
        this.setAction('append');
        this.updatePreview();
        this.focusPrimary();
    }
    private setOperation(operation: 'create' | 'write' | null) {
        this.operation = operation;
        this.updateCacheHint();
        if (!this.active) return;
        this.footer.querySelectorAll<HTMLButtonElement>('button').forEach(el => el.disabled = this.busy);
        this.content.querySelectorAll<HTMLInputElement>('button, textarea, input, select').forEach(el => {
            el.disabled = this.busy || (this.orderSaving && el.tagName === 'SELECT');
        });
        this.updateTemplateState();
        this.updateButton();
        this.changed();
    }
    dismissSecondary(): boolean {
        if (!this.confirmation.hidden) { this.setAction(this.repeatConfirmation ? this.action : this.previousMode); this.focusPrimary(); return true; }
        if (!this.templateDetails.hidden) { this.showTemplate(false); return true; }
        return false;
    }
    async submit(confirmReplacement = false, confirmRepeat = false) {
        if (this.writeBlocked || !this.book || !this.target) return;
        if (this.action === 'overwrite' && (!confirmReplacement || this.confirmation.hidden)) return;
        const repeated = this.plugin.sessionImports.has(this.importKey());
        if (this.action !== 'overwrite' && (repeated || this.bookTargetWarning) && !(confirmRepeat && this.repeatConfirmation && !this.confirmation.hidden)) {
            if (this.repeatConfirmation) return;
            this.repeatConfirmation = true;
            this.confirmation.empty(); this.confirmation.hidden = false;
            this.confirmation.createEl('p', { text: this.scopeSummary() + (repeated ? t('已导入过这本书，是否仍要再次写入 ', 'This book was already imported. Write it again to ') : t('仍要写入 ', 'Write to ')) + this.targetPath + '?' });
            new ButtonComponent(this.confirmation).setButtonText(t('取消', 'Cancel')).onClick(() => this.dismissSecondary());
            this.addConfirmButton(repeated ? t('仍然导入', 'Import again') : t('仍然写入', 'Import anyway'), false);
            this.updateButton(); this.focusPrimary(); return;
        }
        const target = this.target, action = this.action;
        const importKey = this.importKey();
        this.setOperation('write');
        this.recovery.buttonEl.hidden = true;
        this.status.setText(t('正在写入…', 'Writing…'));
        try {
            if (action === 'overwrite') this.checkReplacement(target);
            else this.checkTarget(target);
            const { text, count } = renderNoteBatch(this.notes, this.template);
            if (!text.trim()) throw new UserError(t('模板生成了空内容，请调整模板。', 'The template produced empty content. Adjust the template.'));
            if (action === 'cursor') {
                if (!this.view || !this.app.workspace.getLeavesOfType('markdown').some(leaf => leaf.view === this.view) ||
                    this.view.file !== target || !this.initialCursor || this.view.editor.getValue() !== this.initialEditorText) {
                    this.recovery.buttonEl.hidden = false;
                    throw new UserError(t('原笔记已关闭、切换或内容已变化。可改为文末追加。', 'The original note was closed or changed. You can append to the end instead.'));
                }
                const { line, ch } = this.initialCursor;
                const lines = this.initialEditorText?.split('\n', line + 2) ?? [];
                const insertion = formatCursorInsertion(text, lines[line] ?? '', ch, lines[line + 1]);
                this.view.editor.replaceRange(insertion, this.initialCursor);
            } else await this.app.vault.process(target, content => {
                // Recheck inside the atomic edit in case the file changed while waiting for the vault.
                if (action === 'overwrite') this.checkReplacement(target, content);
                else this.checkTarget(target);
                return mergeNote(content, text, action);
            });
            this.completed = true;
            this.plugin.sessionImports.add(importKey);
            new Notice(count + t(' 条笔记已写入 ', count === 1 ? ' note written to ' : ' notes written to ') + this.targetPath);
        } catch (error) { if (this.active) this.status.setText(errorMessage(error)); }
        finally {
            this.setOperation(null);
            if (this.completed && this.active) this.done();
        }
    }
    onunload() { this.active = false; window.clearTimeout(this.renderTimer); this.menu?.hide(); }
}
