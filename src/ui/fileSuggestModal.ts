import { App, SuggestModal, TFile, normalizePath } from 'obsidian';
import { t, UserError } from '../i18n';

export type NoteSuggestion =
    | { kind: 'existing'; file: TFile }
    | { kind: 'create'; path: string; basename: string };

const MAX_NOTE_BASENAME = 180;
const WINDOWS_RESERVED_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

export function toNewNotePath(raw: string): string {
    let base = Array.from(raw.trim(), ch => (ch.charCodeAt(0) < 32 ? ' ' : ch))
        .join('')
        .replace(/\.md$/i, '')
        .replace(/[\\/:*?"<>|]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^\.+|\.+$/g, '')
        .trim()
        .slice(0, MAX_NOTE_BASENAME)
        .replace(/^\.+|\.+$/g, '')
        .trim();
    if (!base) return '';
    if (WINDOWS_RESERVED_NAME.test(base)) base += ' note';
    return normalizePath(base + '.md');
}

export async function createTargetNote(app: App, path: string): Promise<TFile> {
    const existing = app.vault.getAbstractFileByPath(path);
    if (existing instanceof TFile) return existing;
    if (existing) throw new UserError(t('同名目录已存在，请换一个笔记名。', 'A folder with that name already exists. Choose another name.'));
    return app.vault.create(path, '');
}

export class FileSuggestModal extends SuggestModal<NoteSuggestion> {
    private chosen = false;
    constructor(
        app: App,
        private select: (item: NoteSuggestion) => void,
        private restoreFocus: () => void,
        private suggestedName = ''
    ) {
        super(app);
        this.setPlaceholder(t('搜索已有笔记，或输入新笔记名…', 'Search existing notes or type a new note name…'));
    }
    getSuggestions(query: string): NoteSuggestion[] {
        const files = this.app.vault.getMarkdownFiles();
        const needle = query.toLocaleLowerCase();
        const matched: NoteSuggestion[] = files
            .filter(file => file.path.toLocaleLowerCase().includes(needle))
            .map(file => ({ kind: 'existing', file }));
        const candidatePath = toNewNotePath(query.trim() || this.suggestedName);
        if (candidatePath && !files.some(file => file.path.toLocaleLowerCase() === candidatePath.toLocaleLowerCase())) {
            // Keep Enter on the first existing match while making creation visible in large vaults.
            matched.splice(1, 0, { kind: 'create', path: candidatePath, basename: candidatePath.slice(0, -3) });
        }
        return matched;
    }
    renderSuggestion(item: NoteSuggestion, el: HTMLElement) {
        if (item.kind === 'existing') {
            el.createDiv({ text: item.file.basename });
            el.createEl('small', { text: item.file.path, cls: 'moonreader-meta' });
            return;
        }
        el.createDiv({ text: t('新建笔记：', 'Create note: ') + item.basename });
        el.createEl('small', { text: t('仓库根目录 · ', 'Vault root · ') + item.path, cls: 'moonreader-meta' });
    }
    onChooseSuggestion(item: NoteSuggestion) {
        if (this.chosen) return;
        this.chosen = true;
        this.select(item);
    }
    onClose() { super.onClose(); if (!this.chosen) this.restoreFocus(); }
}
