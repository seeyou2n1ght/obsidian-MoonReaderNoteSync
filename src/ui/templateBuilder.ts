import { Component, MarkdownRenderer, App } from 'obsidian';
import type { MoonReaderNote } from '../utils/anParser';
import { t } from '../i18n';

// Each preview owns its render lifecycle. Superseded renders never replace newer content.
export class NotePreview extends Component {
    private renderOwner: Component | null = null;
    private revision = 0;
    constructor(private app: App, private el: HTMLElement) { super(); }
    async render(text: string, sourcePath: string) {
        const revision = ++this.revision;
        if (this.renderOwner) this.removeChild(this.renderOwner);
        const owner = this.addChild(new Component());
        this.renderOwner = owner;
        const staging = this.el.createDiv();
        staging.remove();
        staging.addClass('markdown-rendered');
        try {
            await MarkdownRenderer.render(this.app, text, staging, sourcePath, owner);
            if (revision !== this.revision) return false;
            this.el.replaceChildren(staging);
            return true;
        } catch (error) {
            console.error('[MoonReader Note Sync] Preview render failed:', error);
            if (revision === this.revision) this.el.setText(t('预览失败，请检查模板。', 'Preview failed. Check the template.'));
            return false;
        }
    }
    onunload() { this.revision++; }
}

const templateFields = {
    bookName: () => t('书名', 'Book'),
    chapter: () => t('章节索引', 'Chapter index'),
    highlightText: () => t('高亮原文', 'Highlight'),
    note: () => t('批注', 'Note'),
    color: () => t('高亮颜色', 'Color'),
    timestamp: () => t('UTC 时间', 'UTC time'),
    id: () => t('笔记编号', 'Note ID')
};

// Inspect the template only. Book text may itself contain braces or field names.
export function templateError(value: string): string {
    if (!value.trim()) return t('模板不能为空。', 'The template cannot be empty.');
    let open = '';
    for (const [token, marker, field] of value.matchAll(/\{([#/]?)([\p{L}_][\p{L}\p{N}_-]*)\}/gu)) {
        if (!Object.hasOwn(templateFields, field)) return t('未知模板字段，请检查拼写。', 'Unknown template field. Check the spelling.') + ' ' + token;
        if (marker === '#') {
            if (open) return t('条件块不能嵌套。', 'Conditional blocks cannot be nested.') + ' ' + token;
            open = field;
        } else if (marker === '/') {
            if (open !== field) return t('条件块结束标记不匹配。', 'Unmatched closing tag.') + ' ' + token;
            open = '';
        }
    }
    return open ? t('条件块缺少结束标记 ', 'Missing closing tag ') + '{/' + open + '}' : '';
}

export class TemplateBuilderUI {
    static build(container: HTMLElement, initial: string, onChange: (value: string) => void) {
        const editor = container.createEl('textarea', { cls: 'moonreader-template-textarea', attr: { 'aria-label': t('笔记模板', 'Note template'), spellcheck: 'false' } });
        editor.value = initial;
        container.createDiv({
            cls: 'moonreader-meta moonreader-field-hint',
            text: t(
                '可用字段 · 点击插入到光标处；支持 {#note}…{/note} 在字段非空时显示',
                'Available fields · Click to insert at the cursor; wrap with {#note}…{/note} to show only when non-empty'
            )
        });
        const fields = container.createDiv({ cls: 'moonreader-fields' });
        const insert = (value: string) => {
            editor.setRangeText(value, editor.selectionStart, editor.selectionEnd, 'end');
            editor.focus();
            onChange(editor.value);
        };
        for (const [field, getLabel] of Object.entries(templateFields)) {
            const label = getLabel();
            const value = '{' + field + '}';
            const button = fields.createEl('button', { attr: { type: 'button', title: label + ' · ' + t('点击或拖入模板', 'Click or drag into the template'), 'aria-label': label + ' ' + value } });
            button.createEl('code', { text: value });
            button.createSpan({ text: label });
            button.draggable = true;
            button.addEventListener('click', () => insert(value));
            button.addEventListener('dragstart', event => event.dataTransfer?.setData('text/plain', value));
        }
        const conditional = fields.createEl('button', { attr: {
            type: 'button',
            title: t('有批注时显示 · 点击插入或包裹选中文本', 'Show only when note is non-empty · Click to insert or wrap selection'),
            'aria-label': t('有批注时显示 {#note}…{/note}', 'Conditional note {#note}…{/note}')
        } });
        conditional.createEl('code', { text: '{#note}' });
        conditional.createSpan({ text: t('有批注时显示', 'If note') });
        conditional.draggable = true;
        conditional.addEventListener('click', () => {
            const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
            insert(selected ? '{#note}' + selected + '{/note}' : '{#note}{note}{/note}');
        });
        conditional.addEventListener('dragstart', event => event.dataTransfer?.setData('text/plain', '{#note}{note}{/note}'));
        editor.addEventListener('input', () => onChange(editor.value));
        return editor;
    }
    static sample(): MoonReaderNote[] {
        return [
            {
                id: '12345678',
                bookName: t('阅读示例', 'Reading example'),
                chapter: '4',
                offset: 120,
                highlightText: t('这是书中的第一段高亮。', 'First highlighted passage from a book.'),
                note: t('这是我的阅读批注。', 'My reading note.'),
                colorHex: '#FFEB3B',
                timestamp: '2026-01-01 12:00:00'
            },
            {
                id: '12345679',
                bookName: t('阅读示例', 'Reading example'),
                chapter: '4',
                offset: 280,
                highlightText: t('这是一条没有批注的纯高亮。', 'A highlight without a personal note.'),
                note: '',
                colorHex: '#FFEB3B',
                timestamp: '2026-01-01 12:05:00'
            }
        ];
    }
}
