export const noteOrders = ['backup', 'chapter-asc', 'chapter-desc', 'time-asc', 'time-desc'] as const;
export type NoteOrder = typeof noteOrders[number];

export function isNoteOrder(value: unknown): value is NoteOrder {
    return noteOrders.some(order => order === value);
}

export const DEFAULT_NOTE_PATH = 'Apps/Books/.Moon+/Cache/';

export interface WebDavFolder {
    // Keep the verified directory as the cache key and for older plugin versions.
    webDavUrl: string;
    webDavNotePath: string;
}

export interface MoonReaderSyncSettings extends WebDavFolder {
    username: string;
    secretId: string;
    noteOrder: NoteOrder;
    bookListLimit: number;
    bookListSort: 'backup-date' | 'title';
    bookListDirection: 'asc' | 'desc';
    
    insertAction: "ask" | "append";
    
    noteTemplate: string;
}

export const DEFAULT_SETTINGS: MoonReaderSyncSettings = {
    webDavUrl: '',
    webDavNotePath: DEFAULT_NOTE_PATH,
    username: '',
    secretId: '',
    noteOrder: 'backup',
    bookListLimit: 0,
    bookListSort: 'backup-date',
    bookListDirection: 'desc',
    
    insertAction: "ask",
    
    noteTemplate: '> {highlightText} ^{id}\n{#note}> <span style="color: {color}">{note}</span>\n{/note}\n'
}
