import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { harness, button, input, change, until, deferred, openImport, chooseMode, chooseSort, book } from './helpers.mjs';
import { packed, entry, xml, server, connected, submitConnection, passwordInput, settings } from './webdav-helpers.mjs';

test('library defaults to cursor insertion; closing does not write; overwrite requires confirmation', async t => {
    const h = await harness(t), before = h.files.get(h.target);
    let modal = await openImport(h);
    assert.equal(button(modal.modalEl, 'Insert all 1 note').disabled, false);
    modal.close();
    assert.equal(h.state.writes, 0);
    modal = await openImport(h); chooseMode(h, modal, 'overwrite');
    assert.equal(button(modal.modalEl, 'Replace all 1 note').disabled, true);
    button(modal.modalEl, 'Replace all 1 note').click();
    assert.equal(h.state.writes, 0);
    await until(() => !button(modal.modalEl, 'Confirm replacement').disabled);
    button(modal.modalEl, 'Confirm replacement').click();
    await until(() => h.state.writes === 1);
    assert.ok(h.files.get(h.target).startsWith('---\ntitle: test\n---\n'));
    assert.ok(!h.files.get(h.target).includes('Original body.'));
    assert.notEqual(h.files.get(h.target), before);
});

test('replacement refuses a renamed file or a concurrent edit and requires fresh confirmation', async t => {
    for (const changeTarget of ['rename', 'rename while waiting', 'edit']) {
        const h = await harness(t), modal = await openImport(h);
        chooseMode(h, modal, 'overwrite');
        const confirm = button(modal.modalEl, 'Confirm replacement');
        await until(() => !confirm.disabled);
        const original = h.files.get(h.target);
        if (changeTarget === 'rename') {
            h.target.path = 'Renamed.md';
            h.state.beforeWrite = () => assert.fail('Do not start processing a different path');
        } else if (changeTarget === 'rename while waiting') h.state.beforeWrite = () => { h.target.path = 'Moved.md'; };
        else h.state.beforeWrite = () => h.files.set(h.target, original + 'Concurrent edit.');
        confirm.click();
        await until(() => /changed|moved/i.test(modal.contentEl.querySelector('.moonreader-status').textContent));
        assert.equal(h.state.writes, 0);
        assert.equal(h.plugin.sessionImports.size, 0);
        assert.equal(h.files.get(h.target), changeTarget === 'edit' ? original + 'Concurrent edit.' : original);
        assert.equal(confirm.disabled, true);
        h.state.beforeWrite = null;
        button(modal.modalEl, 'Cancel').click();
        chooseMode(h, modal, 'overwrite');
        assert.ok(modal.contentEl.querySelector('.moonreader-confirmation').textContent.includes(h.target.path));
        assert.equal(modal.contentEl.querySelector('.moonreader-destination button').textContent, h.target.path);
        await until(() => !button(modal.modalEl, 'Confirm replacement').disabled);
        button(modal.modalEl, 'Confirm replacement').click();
        await until(() => h.state.writes === 1);
        assert.match(h.files.get(h.target), /Highlight/);
    }
});

test('cancelled and failed snapshot reads cannot enable a later replacement', async t => {
    const h = await harness(t), modal = await openImport(h);
    const first = deferred(), second = deferred();
    h.app.vault.read = () => first.promise;
    chooseMode(h, modal, 'overwrite');
    assert.equal(button(modal.modalEl, 'Confirm replacement').disabled, true);
    button(modal.modalEl, 'Cancel').click();
    h.app.vault.read = async () => { await second.promise; throw new Error('Read failed'); };
    chooseMode(h, modal, 'overwrite');
    const confirm = button(modal.modalEl, 'Confirm replacement');
    first.resolve(h.files.get(h.target));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(confirm.disabled, true);
    second.resolve();
    await until(() => /cannot read/i.test(modal.contentEl.querySelector('.moonreader-status').textContent));
    assert.equal(confirm.disabled, true);
    confirm.click();
    assert.equal(h.state.writes, 0);
});

test('import double click commits once; failed write retains target and mode; success closes with a notice', async t => {
    const h = await harness(t), modal = await openImport(h), before = h.files.get(h.target);
    chooseMode(h, modal, 'append'); h.state.failWrite = true;
    button(modal.modalEl, 'Append all 1 note').click();
    await until(() => [...modal.modalEl.querySelectorAll('button')].some(el => el.textContent === 'Append all 1 note' && !el.disabled));
    assert.equal(h.files.get(h.target), before); assert.equal(h.state.writes, 0);
    assert.match(modal.contentEl.textContent, /Append to end/);
    h.state.failWrite = false;
    const gate = deferred(); h.state.beforeWrite = () => gate.promise;
    const submit = button(modal.modalEl, 'Append all 1 note');
    submit.click(); submit.click();
    assert.equal(submit.disabled, true);
    gate.resolve(); await until(() => h.state.writes === 1);
    assert.equal(h.files.get(h.target).split('Highlight').length - 1, 1);
    assert.equal(modal.modalEl.isConnected, false);
    assert.match(h.document.querySelector('.notice').textContent, /1 note written to Target.md/);
});

test('no active note requires a target; stale cursor is refused with an append recovery action', async t => {
    const h = await harness(t);
    const empty = await openImport(h, null);
    assert.equal(h.state.writes, 0);
    button(empty.modalEl, 'Choose note').click();
    const picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    const choices = picker.querySelectorAll('[tabindex="0"]');
    assert.match(choices[0].textContent, /Target.md/);
    assert.match(choices[1].textContent, /Create note: Synthetic book.*Vault root/);
    picker.querySelector('input').dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(h.state.writes, 0);
    await until(() => !button(empty.modalEl, 'Append all 1 note').disabled);
    assert.equal(h.document.activeElement, button(empty.modalEl, 'Append all 1 note'));
    button(empty.modalEl, 'Append all 1 note').click(); await until(() => h.state.writes === 1);
    const stale = await openImport(h);
    h.files.set(h.target, h.files.get(h.target) + 'Concurrent edit.');
    button(stale.modalEl, 'Insert all 1 note').click();
    button(stale.modalEl, 'Import again').click();
    assert.equal(h.state.writes, 1);
    assert.match(stale.contentEl.textContent, /original note.*changed/i);
    button(stale.modalEl, 'Use append instead').click();
    button(stale.modalEl, 'Append all 1 note').click(); button(stale.modalEl, 'Import again').click(); await until(() => h.state.writes === 2);
    assert.match(h.files.get(h.target), /Concurrent edit/);
});

test('changing overwrite target resets confirmation and canceling picker preserves context', async t => {
    const h = await harness(t), modal = await openImport(h);
    chooseMode(h, modal, 'overwrite');
    assert.equal(modal.contentEl.querySelector('.moonreader-import-actions').hidden, true);
    button(modal.modalEl, 'Cancel').click();
    modal.contentEl.querySelector('.moonreader-destination button').click();
    let picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    picker.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(modal.contentEl.querySelector('.moonreader-confirmation').hidden, true);
    modal.contentEl.querySelector('.moonreader-destination button').click();
    picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    const search = picker.querySelector('input'); change(h, search, 'Other');
    search.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.match(modal.contentEl.textContent, /Other.md/);
    assert.equal(modal.contentEl.querySelector('.moonreader-confirmation').hidden, true);
    await until(() => !button(modal.modalEl, 'Append all 1 note').disabled);
    assert.equal(h.state.writes, 0);
});

test('preview ignores stale async renders and closing disposes its components', async t => {
    const h = await harness(t), gates = new Map();
    h.host.MarkdownRenderer.render = async (_app, text, el) => { const gate = deferred(); gates.set(text, gate); await gate.promise; el.textContent = text; };
    const el = h.document.createElement('div'), preview = new h.NotePreview(h.app, el);
    preview.load();
    const old = preview.render('old', ''), latest = preview.render('latest', '');
    gates.get('latest').resolve(); await latest;
    gates.get('old').resolve(); await old;
    assert.equal(el.textContent, 'latest');
    const closing = preview.render('closed', ''); preview.unload();
    gates.get('closed').resolve(); await closing;
    assert.equal(el.textContent, 'latest');
});

test('selection and search update the preview in the same dialog and no matches disables insertion', async t => {
    const h = await harness(t), modal = await openImport(h);
    h.plugin.cache.books = [book, { ...book, fileHref: 'https://fixture.test/other.an', bookName: 'Second book', notes: [{ ...book.notes[0], highlightText: 'Second highlight' }] }];
    h.plugin.notify();
    const first = modal.contentEl.querySelector('[role=option]'); first.focus();
    first.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    assert.equal(h.document.activeElement.getAttribute('aria-selected'), 'true');
    assert.match(h.document.activeElement.textContent, /Second book/);
    modal.contentEl.querySelector('[role=option][title="Second book"]').click();
    await until(() => modal.contentEl.querySelector('.moonreader-preview').textContent.includes('Second highlight'));
    assert.equal(h.document.querySelectorAll('[role=dialog]').length, 1);
    assert.equal(h.state.writes, 0);
    change(h, modal.inputEl, 'no matches');
    assert.equal(button(modal.modalEl, 'Insert all 0 notes').disabled, true);
    assert.equal(modal.contentEl.querySelector('.moonreader-reading > div').hidden, true);
    change(h, modal.inputEl, 'Synthetic');
    await until(() => !button(modal.modalEl, 'Insert all 1 note').disabled);
    button(modal.modalEl, 'Insert all 1 note').click();
    assert.equal(h.state.writes, 1);
    assert.equal(modal.modalEl.isConnected, false);
});

test('an unconfigured library shows a setup action without sending a request', async t => {
    const h = await harness(t), modal = await openImport(h);
    const cache = h.plugin.cache;
    let requests = 0;
    h.host.requestUrl = async () => { requests++; throw new Error('Unexpected request'); };
    assert.match(modal.contentEl.querySelector('[role=status]').textContent, /Backup not configured/);
    assert.equal(h.document.querySelectorAll('[role=dialog]').length, 1);
    assert.equal(h.plugin.cache, cache);
    assert.equal(requests, 0);
    assert.equal(h.state.saves, 0);
    button(modal.contentEl, 'Connect backup').click();
    assert.equal(h.document.querySelectorAll('[role=dialog]').length, 2);
    assert.ok(button(h.document.querySelector('.moonreader-connection'), 'Test connection'));
});

test('keyboard cannot bypass overwrite confirmation; choosing another book cancels replacement', async t => {
    const h = await harness(t), modal = await openImport(h);
    chooseMode(h, modal, 'overwrite');
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    assert.equal(h.state.writes, 0);
    h.plugin.cache.books = [book, { ...book, fileHref: 'https://fixture.test/other.an', bookName: 'Second book' }];
    h.plugin.notify();
    modal.contentEl.querySelector('[role=option][title="Second book"]').click();
    assert.equal(modal.contentEl.querySelector('.moonreader-confirmation').hidden, true);
    await until(() => !button(modal.modalEl, 'Append all 1 note').disabled);
});

test('close waits for the pending write and prevents repeated submission and selection changes', async t => {
    const h = await harness(t), modal = await openImport(h), gate = deferred();
    chooseMode(h, modal, 'append'); h.state.beforeWrite = () => gate.promise;
    button(modal.modalEl, 'Append all 1 note').click();
    modal.close();
    assert.equal(modal.modalEl.isConnected, true);
    assert.equal(modal.inputEl.disabled, true);
    assert.equal(modal.contentEl.querySelector('button[aria-label="Book order"]').disabled, true);
    assert.equal(modal.contentEl.querySelector('[role=option]').disabled, true);
    gate.resolve();
    await until(() => !modal.modalEl.isConnected);
    assert.equal(h.state.writes, 1);
});

test('template fields insert into the editor selection and update the actual rendered preview', async t => {
    const h = await harness(t), modal = await openImport(h), editor = modal.contentEl.querySelector('textarea');
    change(h, editor, '{highlightText}'); editor.setSelectionRange(0, editor.value.length);
    const field = modal.contentEl.querySelector('button[aria-label="Book {bookName}"]');
    field.click();
    assert.equal(editor.value, '{bookName}');
    assert.equal(h.document.activeElement, editor);
    await until(() => modal.contentEl.querySelector('.moonreader-preview').textContent.includes('Synthetic book'));
    assert.equal(h.state.saves, 0);
});

test('library falls back to an open Markdown note but does not use a closed recent view', async t => {
    const h = await harness(t);
    h.plugin.cache.books = [book]; h.app.workspace.getActiveViewOfType = () => null;
    h.app.workspace.getMostRecentLeaf = () => ({ view: {} });
    h.plugin.openLibrary(false);
    assert.ok(button(h.document.querySelector('.moonreader-library'), 'Insert all 1 note'));
    h.plugin.browser.close();
    h.plugin.recentMarkdownView = h.view;
    h.app.workspace.getLeavesOfType = () => [];
    h.plugin.openLibrary(false);
    assert.ok(button(h.document.querySelector('.moonreader-library'), 'Choose note'));
    assert.equal(h.state.writes, 0);
});

test('repeated imports require explicit confirmation and keyboard/cancel cannot duplicate content', async t => {
    const h = await harness(t);
    let modal = await openImport(h); chooseMode(h, modal, 'append');
    button(modal.modalEl, 'Append all 1 note').click(); await until(() => h.state.writes === 1);
    modal = await openImport(h); chooseMode(h, modal, 'append');
    assert.match(modal.contentEl.querySelector('.moonreader-warning').textContent, /already imported/);
    button(modal.modalEl, 'Append all 1 note').click();
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assert.equal(h.state.writes, 1);
    button(modal.modalEl, 'Cancel').click(); assert.equal(h.state.writes, 1);
    button(modal.modalEl, 'Append all 1 note').click(); button(modal.modalEl, 'Import again').click();
    await until(() => h.state.writes === 2);
    assert.equal(h.files.get(h.target).split('Highlight').length - 1, 2);
});

test('annotation scope uses sorted entries for preview, confirmation, write and notice', async t => {
    const h = await harness(t), modal = await openImport(h);
    const notes = ['six', ' ', 'four', 'three', ' <br> ', 'one'].map((note, i) =>
        ({ ...book.notes[0], highlightText: String(6 - i), chapter: String(6 - i), note }));
    h.plugin.cache.books = [{ ...book, notes }];
    await h.plugin.updateSettings({ noteTemplate: '{highlightText}-{note}', noteOrder: 'chapter-asc' });
    h.plugin.notify();
    const root = modal.contentEl, scope = root.querySelector('.moonreader-scope');
    const preview = root.querySelector('.moonreader-book-preview');
    assert.equal(button(scope, 'All 6').getAttribute('aria-pressed'), 'true');
    chooseMode(h, modal, 'append');
    chooseMode(h, modal, 'overwrite');
    await until(() => !button(root, 'Confirm replacement').disabled);
    button(scope, 'Annotated 4').click();
    assert.equal(root.querySelector('.moonreader-confirmation').hidden, true);
    const submit = button(root, 'Append 4 annotated notes');
    assert.equal(submit.disabled, true);
    await until(() => !submit.disabled);
    assert.equal(preview.textContent, '1-one3-three4-four');
    assert.match(root.querySelector('.moonreader-preview-range').textContent, /Preview 3 \/ 4 notes/);
    button(root, 'Preview all').click();
    await until(() => preview.textContent === '1-one3-three4-four6-six');
    chooseMode(h, modal, 'overwrite');
    assert.match(root.querySelector('.moonreader-confirmation').textContent, /Annotated 4 notes.*Target.md/);
    button(root, 'Cancel').click();
    assert.equal(h.document.activeElement, submit);
    submit.click();
    await until(() => h.state.writes === 1);
    assert.ok(h.files.get(h.target).endsWith('1-one\n\n3-three\n\n4-four\n\n6-six'));
    assert.match(h.document.querySelector('.notice').textContent, /4 notes written to Target.md/);
});

test('same-book refresh never widens an empty annotation scope, switching books resets it', async t => {
    const h = await harness(t), modal = await openImport(h);
    const plain = { ...book.notes[0], note: '' };
    const mixed = { ...book, notes: [plain, book.notes[0]] };
    const other = { ...mixed, fileHref: 'other.an', bookName: 'Other' };
    h.plugin.cache.books = [mixed, other]; h.plugin.notify();
    const root = modal.contentEl;
    button(root, 'Annotated 1').click();
    h.plugin.cache.books = [{ ...mixed, notes: [plain] }, other]; h.plugin.notify();
    await until(() => !root.querySelector('.moonreader-preview-status').textContent);
    assert.equal(button(root, 'Annotated 0').getAttribute('aria-pressed'), 'true');
    assert.equal(button(root, 'Insert 0 annotated notes').disabled, true);
    assert.equal(root.querySelector('.moonreader-book-preview').textContent, '');
    assert.match(root.textContent, /No annotations/);
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assert.equal(h.state.writes, 0);
    root.querySelector('[title="Other"][role="option"]').click();
    assert.equal(button(root, 'All 2').getAttribute('aria-pressed'), 'true');
    await until(() => !button(root, 'Insert all 2 notes').disabled);
    modal.close();
});

test('search keeps rows, shows backup dates and handles keyboard navigation without a hidden write', async t => {
    const h = await harness(t), modal = await openImport(h);
    h.plugin.cache.books = [{ ...book, lastModified: '2026-02-02T12:00:00Z' }, { ...book, fileHref: 'b.an', bookName: 'Other', lastModified: 'invalid' }];
    h.plugin.notify();
    const root = modal.contentEl, workspace = root.querySelector('.moonreader-workspace');
    const toggle = root.querySelector('.moonreader-switch-book');
    Object.defineProperty(toggle, 'offsetWidth', { value: 260 });
    const first = root.querySelector('[role=option]');
    assert.match(first.querySelector('.moonreader-book-date').textContent, /Backup .*2026/);
    assert.equal(root.querySelectorAll('.moonreader-book-date').length, 1);
    const key = (el, key, options) => el.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key, ...options, bubbles: true, cancelable: true }));
    key(toggle, 'f', { metaKey: true });
    assert.equal(h.document.activeElement, modal.inputEl);
    assert.equal(workspace.dataset.picker, 'open');
    change(h, modal.inputEl, 'synthetic');
    assert.equal(root.querySelector('[role=option]'), first);
    key(modal.inputEl, 'Enter', { isComposing: true });
    key(modal.inputEl, 'Escape', { isComposing: true });
    assert.equal(modal.modalEl.isConnected, true);
    assert.equal(workspace.dataset.picker, 'open');
    key(modal.inputEl, 'Escape');
    assert.equal(modal.inputEl.value, '');
    assert.equal(root.querySelector('[role=option]'), first);
    change(h, modal.inputEl, 'missing');
    assert.equal(root.querySelector('.moonreader-no-results').hidden, false);
    root.querySelector('[aria-label="Clear search"]').click();
    assert.equal(modal.inputEl.value, '');
    assert.equal(root.querySelectorAll('[role=option]').length, 2);
    await until(() => !button(root, 'Insert all 1 note').disabled);
    key(modal.inputEl, 'Enter', { ctrlKey: true });
    assert.equal(workspace.dataset.picker, 'closed');
    assert.equal(h.document.activeElement, button(root, 'Insert all 1 note'));
    assert.equal(key(h.document.activeElement, 'Enter', { repeat: true }), false);
    key(h.document.activeElement, 'Enter', { ctrlKey: true, repeat: true });
    assert.equal(h.state.writes, 0);
    key(toggle, 'f', { ctrlKey: true });
    key(modal.inputEl, 'Escape');
    assert.equal(h.document.activeElement, toggle);
    assert.equal(modal.modalEl.isConnected, true);
    modal.close();
});

test('library refresh button cancels pending checks and is disabled during cache commit', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const modal = await openImport(h), root = modal.contentEl;
    const pending = deferred(); dav.state.beforeList = () => pending.promise;
    button(root, 'Refresh').click();
    await until(() => dav.state.requests.length === 1);
    button(root, 'Cancel refresh').click();
    await until(() => !h.plugin.syncing);
    assert.match(root.querySelector('[role=status]').textContent, /Refresh cancelled.*local cache/);
    assert.equal(root.querySelector('progress').hidden, true);
    assert.equal(button(root, 'Insert all 1 note').disabled, false);
    const commit = deferred(), storage = h.app.vault.adapter;
    const write = storage.write.bind(storage);
    storage.write = async (...args) => { await commit.promise; return write(...args); };
    pending.resolve();
    button(root, 'Refresh').click();
    await until(() => h.plugin.syncing && !h.plugin.canCancelRefresh);
    assert.equal(button(root, 'Saving…').disabled, true);
    commit.resolve();
    await until(() => !h.plugin.syncing);
    assert.equal(h.plugin.libraryPhase, 'ready');
    assert.equal(button(root, 'Refresh').disabled, false);
    modal.close();
});

test('editing during a template save preserves the later draft and allows another save in both editors', async t => {
    const h = await harness(t), modal = await openImport(h), tab = settings(h);
    for (const [root, label, status, template] of [
        [modal.contentEl, 'Save as default template', '.moonreader-template-status', '{highlightText}'],
        [tab.containerEl, 'Save default template', '.moonreader-settings-template .moonreader-preference-feedback', '{note}']
    ]) {
        const editor = root.querySelector('textarea'), save = button(root, label), pending = deferred();
        h.state.beforeSave = () => pending.promise;
        change(h, editor, template); save.click();
        assert.equal(save.disabled, true);
        change(h, editor, 'Later ' + template);
        pending.resolve();
        await until(() => !save.disabled);
        assert.equal(h.plugin.settings.noteTemplate, template);
        assert.equal(editor.value, 'Later ' + template);
        assert.match(root.querySelector(status).textContent, /unsaved/);
        save.click(); await until(() => !save.disabled);
        assert.equal(h.plugin.settings.noteTemplate, editor.value);
        assert.match(root.querySelector(status).textContent, /template saved/);
    }
    tab.hide(); modal.close();
});

test('library sorts backups before limiting, searches all cached books and never changes cache order', async t => {
    const h = await harness(t);
    const books = [
        { ...book, fileHref: 'https://fixture.test/a.an', bookName: 'Book 10', lastModified: '2026-01-01T00:00:00Z' },
        { ...book, fileHref: 'https://fixture.test/b.an', bookName: 'Book 2', lastModified: '2026-03-01T00:00:00Z' },
        { ...book, fileHref: 'https://fixture.test/c.an', bookName: 'Alpha', lastModified: 'invalid' },
        { ...book, fileHref: 'https://fixture.test/d.an', bookName: 'beta' }
    ];
    const originalOrder = books.map(item => item.fileHref);
    h.plugin.cache.books = books;
    const modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {}); modal.open();
    const titles = () => [...modal.contentEl.querySelectorAll('[role=option] > span:first-child')].map(el => el.textContent);
    assert.deepEqual(titles(), ['Book 2', 'Book 10', 'Alpha', 'beta']);
    await h.plugin.updateSettings({ bookListLimit: 1 }); h.plugin.notify();
    assert.deepEqual(titles(), ['Book 2']);
    assert.match(modal.contentEl.textContent, /Showing 1 \/ 4/);
    change(h, modal.inputEl, 'Alpha');
    assert.deepEqual(titles(), ['Alpha']);
    change(h, modal.inputEl, 'absent');
    assert.deepEqual(titles(), []); assert.equal(button(modal.modalEl, 'Insert all 0 notes').disabled, true);
    change(h, modal.inputEl, '');
    await h.plugin.updateSettings({ bookListSort: 'title', bookListDirection: 'asc', bookListLimit: 0 }); h.plugin.notify();
    assert.deepEqual(titles(), ['Alpha', 'beta', 'Book 2', 'Book 10']);
    assert.deepEqual(h.plugin.cache.books, books);
    assert.deepEqual(h.plugin.cache.books.map(item => item.fileHref), originalOrder);
    assert.equal(h.plugin.cache.books[0].bookName, 'Book 10');
    books[0].lastModified = books[1].lastModified;
    await h.plugin.updateSettings({ bookListSort: 'backup-date', bookListDirection: 'desc' }); h.plugin.notify();
    assert.deepEqual(titles(), ['Book 2', 'Book 10', 'Alpha', 'beta']);
    assert.equal(h.state.writes, 0);
    modal.close();
});

test('sort menu preserves search and selection, saves both directions and keeps unknown dates last', async t => {
    const h = await harness(t);
    h.plugin.cache.books = [
        { ...book, bookName: 'Book A', fileHref: 'https://fixture.test/a.an', lastModified: '2026-01-01T00:00:00Z' },
        { ...book, bookName: 'Book Z', fileHref: 'https://fixture.test/z.an', lastModified: '2026-02-01T00:00:00Z' },
        { ...book, bookName: 'Book M', fileHref: 'https://fixture.test/m.an' },
        { ...book, bookName: 'Book X', fileHref: 'https://fixture.test/x.an', lastModified: 'invalid' }
    ];
    let modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {}); modal.open();
    const titles = () => [...modal.contentEl.querySelectorAll('[role=option]')].map(row => row.title);
    change(h, modal.inputEl, 'Book');
    chooseSort(h, modal, 'Title, ascending'); await until(() => h.plugin.settings.bookListSort === 'title');
    assert.deepEqual(titles(), ['Book A', 'Book M', 'Book X', 'Book Z']);
    assert.equal(modal.inputEl.value, 'Book'); assert.equal(modal.contentEl.querySelector('[aria-selected=true]').title, 'Book Z');
    chooseSort(h, modal, 'Title, descending'); await until(() => h.plugin.settings.bookListDirection === 'desc');
    assert.deepEqual(titles(), ['Book Z', 'Book X', 'Book M', 'Book A']);
    chooseSort(h, modal, 'Backup date, newest first'); await until(() => h.plugin.settings.bookListSort === 'backup-date');
    assert.deepEqual(titles(), ['Book Z', 'Book A', 'Book M', 'Book X']);
    chooseSort(h, modal, 'Backup date, oldest first'); await until(() => h.plugin.settings.bookListDirection === 'asc');
    assert.deepEqual(titles(), ['Book A', 'Book Z', 'Book M', 'Book X']);
    await h.plugin.updateSettings({ bookListLimit: 1 }); h.plugin.notify();
    assert.equal(modal.contentEl.querySelector('[aria-selected=true]').title, 'Book A');
    assert.equal(modal.contentEl.querySelector('.moonreader-book-title').textContent, 'Book A');
    modal.close(); modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {}); modal.open();
    assert.equal(modal.contentEl.querySelector('button[aria-label="Book order"]').textContent, 'Modified ↑');
    const saved = JSON.parse(await fs.readFile(join(h.vault, h.dir, 'data.json'), 'utf8'));
    assert.equal(saved.bookListDirection, 'asc'); assert.equal(saved.bookListSort, 'backup-date');
    assert.equal(h.state.writes, 0); modal.close();
});

test('library shows the configured server and retains explicit replacement target details', async t => {
    const h = await harness(t);
    h.target.path = 'Folder/Target.md';
    const modal = await openImport(h);
    const destination = modal.contentEl.querySelector('.moonreader-destination button');
    assert.equal(destination.textContent, h.target.path); assert.equal(destination.title, h.target.path);
    assert.ok(destination.getAttribute('aria-label').includes(h.target.path));
    assert.equal(modal.contentEl.querySelector('.moonreader-source').hidden, true);
    h.secrets.set('synthetic', 'synthetic-password');
    await h.plugin.updateSettings({ username: 'reader', secretId: 'synthetic' }); h.plugin.notify();
    assert.equal(modal.contentEl.querySelector('.moonreader-source').hidden, true);
    await h.plugin.updateSettings({ webDavUrl: 'https://fixture.test/dav/Apps/Books/.Moon+/Cache/' }); h.plugin.notify();
    assert.equal(modal.contentEl.querySelector('.moonreader-source').hidden, false);
    assert.match(modal.contentEl.querySelector('.moonreader-source').textContent, /fixture\.test/);
    chooseMode(h, modal, 'overwrite');
    assert.ok(modal.contentEl.querySelector('.moonreader-confirmation').textContent.includes(h.target.path));
    assert.equal(h.state.writes, 0); modal.close();
});

test('invalid and duplicate names report inline without requests or secret writes; collision during testing is refused', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    h.secrets.set('shared-webdav', 'untouched-shared-password');
    const tab = settings(h), before = { ...h.plugin.settings }, writes = h.secretState.writes;
    button(tab.containerEl, 'New Keychain').click();
    const name = tab.containerEl.querySelector('input[aria-label="Keychain name"]');
    change(h, passwordInput(tab), 'synthetic-test-password');
    for (const value of ['', 'Home NAS', '中文', 'a'.repeat(65), 'shared-webdav']) {
        change(h, name, value);
        assert.equal(name.getAttribute('aria-invalid'), 'true');
        submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
        assert.equal(h.document.activeElement, name);
        assert.equal(dav.state.requests.length, 0); assert.equal(h.secretState.writes, writes);
        assert.deepEqual(h.plugin.settings, before);
    }
    assert.equal(h.secrets.get('shared-webdav'), 'untouched-shared-password');
    change(h, name, 'moonreader-home-nas');
    assert.equal(name.getAttribute('aria-invalid'), 'false');
    dav.state.beforeList = async () => { h.secrets.set('moonreader-home-nas', 'other-writer-password'); };
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.deepEqual(h.plugin.settings, before);
    assert.equal(h.secrets.get('moonreader-home-nas'), 'other-writer-password');
    assert.equal(h.secretState.writes, writes);
    assert.match(tab.containerEl.querySelector('.moonreader-credential-name-error').textContent, /already exists/);
    button(tab.containerEl, 'Cancel creation').click();
    assert.equal(name.value, ''); assert.equal(passwordInput(tab).value, '');
    tab.hide();
});

test('cached native setting definitions discard hidden drafts before rebuilding controls', async t => {
    const h = await harness(t), dav = await server(t);
    const tab = new h.MoonReaderWebDAVSettingTab(h.app, h.plugin);
    const definitions = tab.getSettingDefinitions();
    const render = () => {
        tab.containerEl.empty();
        for (const definition of definitions) {
            const group = new h.host.SettingGroup(tab.containerEl).setHeading(definition.heading || '');
            for (const item of definition.items || []) item.render?.(new h.host.Setting(group.listEl).setName(item.name).setDesc(item.desc || ''), group);
        }
    };
    render();
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    button(tab.containerEl, 'New Keychain').click();
    change(h, tab.containerEl.querySelector('.moonreader-new-password input[type=text]'), 'unsaved-review-key');
    change(h, passwordInput(tab), 'synthetic-test-password');
    tab.hide(); render();
    assert.equal(passwordInput(tab).value, '');
    assert.equal(tab.containerEl.querySelector('.moonreader-new-password input[type=text]').value, '');
    assert.equal(tab.containerEl.querySelector('.moonreader-new-password').hidden, true);
    assert.equal(input(tab.containerEl, 'Username').value, h.plugin.settings.username);
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, h.plugin.settings.webDavUrl);
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.querySelector('.moonreader-status').textContent, /No credential selected/);
    assert.equal(dav.state.requests.length, 0); assert.equal(h.secretState.writes, 0);
    tab.hide();
});

test('closing the captured Markdown view refuses cursor insertion and allows explicit append recovery', async t => {
    const h = await harness(t), modal = await openImport(h), before = h.files.get(h.target);
    h.app.workspace.getLeavesOfType = () => [];
    button(modal.contentEl, 'Insert all 1 note').click();
    await until(() => !modal.panel.busy);
    assert.equal(h.state.writes, 0);
    assert.equal(h.files.get(h.target), before);
    assert.equal(h.plugin.sessionImports.size, 0);
    assert.equal(modal.panel.completed, false);
    assert.match(modal.contentEl.querySelector('.moonreader-import-feedback .moonreader-status').textContent, /closed/);
    button(modal.contentEl, 'Use append instead').click();
    button(modal.contentEl, 'Append all 1 note').click();
    await until(() => h.state.writes === 1);
    assert.ok(h.files.get(h.target).startsWith(before));
    assert.ok(h.files.get(h.target).includes('Highlight'));
    assert.equal(h.plugin.sessionImports.size, 1);
});

test('a failed import catches up deferred cache, selection and preference changes before retry', async t => {
    const h = await harness(t), modal = await openImport(h), gate = deferred();
    chooseMode(h, modal, 'append'); h.state.beforeWrite = () => gate.promise;
    button(modal.contentEl, 'Append all 1 note').click(); await until(() => modal.panel.busy);
    h.plugin.cache.books = [{ ...book, fileHref: 'https://fixture.test/dav/replacement.an', bookName: 'Replacement book', notes: [{ ...book.notes[0], highlightText: 'New highlight' }] }];
    h.plugin.settings.bookListLimit = 1; h.plugin.notify();
    assert.equal(modal.contentEl.querySelector('.moonreader-book-title').textContent, book.bookName);
    h.state.failWrite = true; gate.resolve(); await until(() => !modal.panel.busy);
    assert.equal(modal.contentEl.querySelector('.moonreader-book-item span').textContent, 'Replacement book');
    assert.equal(modal.contentEl.querySelector('[aria-selected=true]'), null);
    assert.match(modal.contentEl.querySelector('.moonreader-empty').textContent, /Choose a book/);
    assert.equal(button(modal.contentEl, 'Append all 0 notes').disabled, true);
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assert.equal(h.state.writes, 0);
    assert.match(modal.contentEl.querySelector('.moonreader-import-feedback .moonreader-status').textContent, /Operation failed/);
    modal.contentEl.querySelector('.moonreader-book-item').click();
    await until(() => modal.contentEl.querySelector('.moonreader-preview').textContent.includes('New highlight'));
    h.state.failWrite = false; h.state.beforeWrite = null;
    button(modal.contentEl, 'Append all 1 note').click(); await until(() => h.state.writes === 1);
    assert.ok(h.files.get(h.target).includes('New highlight')); assert.ok(!h.files.get(h.target).includes('> Highlight'));
});

test('an import records the source captured before a concurrent cache switch', async t => {
    const h = await harness(t); h.plugin.cache.source = 'old-source';
    const modal = await openImport(h), gate = deferred(); chooseMode(h, modal, 'append'); h.state.beforeWrite = () => gate.promise;
    button(modal.contentEl, 'Append all 1 note').click(); await until(() => modal.panel.busy);
    h.plugin.cache = { ...h.plugin.cache, source: 'new-source', books: [] }; h.plugin.notify();
    gate.resolve(); await until(() => !modal.panel.busy);
    assert.ok(h.plugin.sessionImports.has(JSON.stringify(['old-source', book.fileHref, h.target.path])));
    assert.ok(!h.plugin.sessionImports.has(JSON.stringify(['new-source', book.fileHref, h.target.path])));
});

test('default orders drive the library, bounded and full previews, and complete import', async t => {
    const h = await harness(t), tab = settings(h);
    const pref = label => tab.containerEl.querySelector('select[aria-label^="' + label + '"]');
    change(h, pref('Default book order'), 'title/desc', 'change');
    await until(() => h.plugin.settings.bookListSort === 'title');
    change(h, pref('Default note order'), 'chapter-asc', 'change');
    await until(() => h.plugin.settings.noteOrder === 'chapter-asc');
    const notes = [['X', '10', ''], ['B', '2', '2026-01-01'], ['C', '2', '2026-01-01'], ['A', '1', '2026-02-01']]
        .map(([highlightText, chapter, timestamp]) => ({ ...book.notes[0], highlightText, chapter, timestamp }));
    h.plugin.cache.books = [{ ...book, notes }];
    await h.plugin.updateSettings({ noteTemplate: '{highlightText}' });
    const modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {}); modal.open();
    const preview = () => modal.contentEl.querySelector('.moonreader-book-preview').textContent;
    await until(() => preview() === 'ABC');
    assert.equal(modal.contentEl.querySelector('[aria-label="Book order"]').textContent, 'Title ↓');
    button(modal.contentEl, 'Preview all').click();
    await until(() => preview() === 'ABCX');
    const order = modal.contentEl.querySelector('select[aria-label="Note order"]');
    change(h, order, 'time-asc', 'change');
    await until(() => preview() === 'BCAX');
    change(h, order, 'time-desc', 'change');
    await until(() => preview() === 'ABCX');
    button(modal.contentEl, 'Show first 3').click();
    await until(() => preview() === 'ABC');
    assert.equal(pref('Default note order').value, 'time-desc');
    assert.equal(notes.map(n => n.highlightText).join(''), 'XBCA');
    button(modal.contentEl, 'Insert all 4 notes').click();
    await until(() => h.state.writes === 1);
    assert.ok(h.files.get(h.target).endsWith('A\n\nB\n\nC\n\nX'));
    tab.hide();
});

test('sorting and pending preview block every write entry until the selected order is visible', async t => {
    for (const replace of [false, true]) {
        const h = await harness(t);
        const modal = await openImport(h);
        h.plugin.cache.books = [{ ...book, notes: ['A', 'B', 'C', 'D'].map((highlightText, index) =>
            ({ ...book.notes[0], highlightText, chapter: String(4 - index) })) }];
        change(h, modal.contentEl.querySelector('textarea'), '{highlightText}');
        h.plugin.notify();
        const preview = modal.contentEl.querySelector('.moonreader-book-preview');
        await until(() => preview.textContent === 'ABC');
        if (replace) chooseMode(h, modal, 'overwrite');
        const action = button(modal.contentEl, replace ? 'Confirm replacement' : 'Insert all 4 notes');
        const save = deferred(), render = deferred();
        h.state.beforeSave = () => save.promise;
        const original = h.host.MarkdownRenderer.render;
        h.host.MarkdownRenderer.render = async (...args) => { await render.promise; return original(...args); };
        change(h, modal.contentEl.querySelector('[aria-label="Note order"]'), 'chapter-asc', 'change');
        const checkBlocked = () => {
            assert.equal(action.disabled, true); action.click();
            modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
            assert.equal(h.state.writes, 0);
        };
        checkBlocked();
        save.resolve();
        await until(() => h.plugin.settings.noteOrder === 'chapter-asc');
        assert.equal(preview.textContent, 'ABC');
        checkBlocked(); render.resolve();
        await until(() => !importAction(modal.contentEl).disabled);
        assert.equal(preview.textContent, 'DCB');
        if (replace) {
            assert.equal(modal.contentEl.querySelector('.moonreader-confirmation').hidden, true);
            assert.equal(action.isConnected, false);
            action.click();
            assert.equal(h.state.writes, 0);
            chooseMode(h, modal, 'overwrite');
            const fresh = button(modal.contentEl, 'Confirm replacement');
            await until(() => !fresh.disabled);
            fresh.click();
        } else action.click();
        await until(() => h.state.writes === 1);
        assert.ok(h.files.get(h.target).endsWith('D\n\nC\n\nB\n\nA'));
    }
});

test('expanded preview skips same-book searches and coalesces template edits', async t => {
    const h = await harness(t), modal = await openImport(h);
    h.plugin.cache.books = [{ ...book, notes: Array(120).fill(book.notes[0]) }]; h.plugin.notify();
    button(modal.contentEl, 'Preview all').click();
    await until(() => modal.contentEl.querySelectorAll('.moonreader-book-preview blockquote').length === 240);
    let renders = 0;
    const original = h.host.MarkdownRenderer.render;
    h.host.MarkdownRenderer.render = (...args) => { renders++; return original(...args); };
    for (const query of ['S', 'Sy', 'Syn']) change(h, modal.inputEl, query);
    assert.equal(renders, 0);
    const editor = modal.contentEl.querySelector('textarea');
    for (const template of ['1', '12', '123']) change(h, editor, template);
    assert.equal(button(modal.contentEl, 'Insert all 120 notes').disabled, true);
    await until(() => modal.contentEl.querySelector('.moonreader-book-preview').textContent === '123'.repeat(120));
    assert.equal(renders, 1);
    assert.equal(button(modal.contentEl, 'Insert all 120 notes').disabled, false);
    h.state.beforeSave = async () => { throw new Error('Controlled save failure'); };
    const order = modal.contentEl.querySelector('[aria-label="Note order"]');
    change(h, order, 'chapter-desc', 'change');
    await until(() => !order.disabled);
    assert.equal(order.value, 'backup');
    assert.match(modal.contentEl.querySelector('.moonreader-preview-toolbar').textContent, /Order was not saved.*Backup order/);
    assert.equal(button(modal.contentEl, 'Insert all 120 notes').disabled, false);
    modal.close();
});

test('changing book with arrow keys preserves other rows and points to the selected option', async t => {
    const h = await harness(t);
    h.plugin.cache.books = ['A', 'B', 'C'].map(name => ({ ...book, bookName: name, fileHref: name + '.an' }));
    h.plugin.openLibrary(false);
    const modal = h.plugin.browser;
    const rows = [...modal.contentEl.querySelectorAll('[role=option]')];
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assert.deepEqual([...modal.contentEl.querySelectorAll('[role=option]')].map((row, i) => row === rows[i]), [true, true, true]);
    assert.equal(modal.inputEl.getAttribute('aria-activedescendant'), rows[1].id);
    assert.equal(modal.contentEl.querySelector('[aria-selected=true]'), rows[1]);
});

test('search and keyboard navigation reach all books across offscreen groups', async t => {
    const h = await harness(t);
    h.plugin.cache.books = Array.from({ length: 101 }, (_, i) => ({ ...book, fileHref: i + '.an', bookName: 'Book ' + i }));
    h.plugin.openLibrary(false);
    const modal = h.plugin.browser;
    const key = key => modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key, bubbles: true }));
    const selected = () => modal.contentEl.querySelector('[aria-selected=true]');
    key('ArrowUp');
    const last = selected();
    assert.equal(last.title, 'Book 100');
    change(h, modal.inputEl, 'Book 100');
    assert.equal(selected(), last);
    change(h, modal.inputEl, '');
    assert.equal(selected(), last);
    assert.equal(modal.contentEl.querySelectorAll('[role=option]').length, 101);
    key('ArrowDown');
    assert.equal(selected().title, 'Book 0');
    assert.equal(h.state.writes, 0);
});

test('compact picker keeps the query and selection while toggling between list and preview', async t => {
    const h = await harness(t), modal = await openImport(h);
    const workspace = modal.contentEl.querySelector('.moonreader-workspace');
    const toggle = workspace.querySelector('.moonreader-switch-book');
    assert.equal(workspace.dataset.picker, 'closed');
    toggle.click();
    change(h, modal.inputEl, 'Synthetic');
    modal.contentEl.querySelector('[role=option]').click();
    assert.equal(workspace.dataset.picker, 'closed');
    toggle.click(); assert.equal(modal.inputEl.value, 'Synthetic');
    assert.equal(modal.contentEl.querySelector('[aria-selected=true]').title, book.bookName);
    h.plugin.cache.books = []; h.plugin.notify();
    assert.equal(workspace.dataset.picker, 'open');
    assert.equal(modal.contentEl.querySelector('.moonreader-import-actions .mod-cta').disabled, true);
});

test('reading pane keeps toolbar outside scrollable body, resets body scroll, and separates trailing-note quotes', async t => {
    const h = await harness(t);
    const notes = [
        { ...book.notes[0], id: '1', highlightText: 'Quote one', note: 'My note' },
        { ...book.notes[0], id: '2', highlightText: 'Quote two', note: '' }
    ];
    h.plugin.cache.books = [
        { ...book, bookName: 'Alpha book', notes },
        { ...book, fileHref: 'https://fixture.test/second.an', bookName: 'Beta book', notes: [notes[1]] }
    ];
    await h.plugin.updateSettings({ noteTemplate: '> {highlightText}\n\n{note}' });
    const modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {});
    modal.open();
    const toolbar = modal.contentEl.querySelector('.moonreader-preview-toolbar');
    const body = modal.contentEl.querySelector('.moonreader-reading-body');
    const preview = modal.contentEl.querySelector('.moonreader-book-preview');
    assert.ok(toolbar && body && preview);
    assert.equal(toolbar.parentElement, body.parentElement);
    assert.equal(body.contains(toolbar), false);
    assert.equal(body.contains(preview), true);
    await until(() => preview.querySelectorAll('blockquote').length === 2);
    assert.deepEqual([...preview.querySelectorAll('blockquote')].map(el => el.textContent), ['Quote one', 'Quote two']);
    assert.deepEqual([...preview.querySelectorAll('p')].map(el => el.textContent), ['My note']);
    body.scrollTop = 120;
    button(modal.contentEl, 'Adjust template').click();
    assert.equal(body.scrollTop, 0);
    body.scrollTop = 80;
    modal.contentEl.querySelector('[role=option][title="Beta book"]').click();
    assert.equal(body.scrollTop, 0);
    modal.close();
});

test('target picker creates a new note, template draft tracks dirty/reset state, and modal shortcuts respect textarea and popover', async t => {
    const h = await harness(t), modal = await openImport(h);
    const editor = modal.contentEl.querySelector('textarea');
    const toggle = button(modal.contentEl, 'Adjust template');
    assert.ok(button(modal.contentEl, 'Settings'));
    toggle.click();
    assert.equal(toggle.textContent, 'Hide template');
    assert.equal(toggle.dataset.open, 'true');
    const reset = button(modal.contentEl, 'Reset to default');
    assert.equal(reset.disabled, true);
    change(h, editor, '{highlightText}');
    assert.equal(toggle.dataset.dirty, 'true');
    assert.match(toggle.textContent, /^Hide template · modified$/);
    assert.equal(reset.disabled, false);
    editor.setSelectionRange(0, editor.value.length);
    modal.contentEl.querySelector('button[aria-label="Conditional note {#note}…{/note}"]').click();
    assert.equal(editor.value, '{#note}{highlightText}{/note}');
    editor.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    assert.equal(h.state.writes, 0);
    reset.click();
    assert.equal(editor.value, h.plugin.settings.noteTemplate);
    assert.equal(toggle.dataset.dirty, 'false');
    assert.equal(reset.disabled, true);
    assert.match(modal.contentEl.querySelector('.moonreader-template-status').textContent, /Reset to default/);
    toggle.click();
    assert.equal(toggle.textContent, 'Adjust template');
    assert.equal(toggle.dataset.open, 'false');

    h.plugin.cache.books = [{ ...book, notes: Array.from({ length: 5 }, (_, i) => ({ ...book.notes[0], id: String(i + 1), highlightText: 'Note ' + (i + 1) })) }];
    h.plugin.notify();
    await until(() => !modal.contentEl.querySelector('.moonreader-preview-more').hidden);
    assert.match(modal.contentEl.querySelector('.moonreader-preview-more').textContent, /2 more notes not shown/);
    button(modal.contentEl, 'Show all 5 notes').click();
    await until(() => modal.contentEl.querySelector('.moonreader-preview-more').hidden);
    assert.match(modal.contentEl.querySelector('.moonreader-book-preview').textContent, /Note 5/);

    const details = modal.contentEl.querySelector('.moonreader-source');
    details.open = true;
    modal.modalEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(details.open, false);
    assert.equal(modal.modalEl.isConnected, true);
    details.open = true;
    modal.contentEl.querySelector('.moonreader-book-title').click();
    assert.equal(details.open, false);

    modal.contentEl.querySelector('.moonreader-destination button').click();
    const picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    const search = picker.querySelector('input');
    change(h, search, 'Brand New Book');
    search.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => modal.contentEl.querySelector('.moonreader-destination button').textContent === 'Brand New Book.md');
    await until(() => !button(modal.modalEl, 'Append all 5 notes').disabled);
    button(modal.modalEl, 'Append all 5 notes').click();
    await until(() => h.state.writes === 1);
    const created = [...h.files.keys()].find(file => file.path === 'Brand New Book.md');
    assert.ok(created);
    assert.match(h.files.get(created), /Note 5/);
});

test('target creation handles folder conflict and vault failure; settings template updates sync cleanly', async t => {
    const h = await harness(t), modal = await openImport(h);
    const tab = settings(h);
    const settingsEditor = tab.containerEl.querySelector('textarea');
    change(h, settingsEditor, '> {highlightText}');
    button(tab.containerEl, 'Save default template').click();
    await until(() => h.plugin.settings.noteTemplate === '> {highlightText}');
    assert.equal(modal.contentEl.querySelector('textarea').value, '> {highlightText}');
    assert.equal(button(modal.contentEl, 'Adjust template').dataset.dirty, 'false');

    // Local dirty draft is preserved when default template changes elsewhere.
    change(h, modal.contentEl.querySelector('textarea'), '{note}');
    change(h, settingsEditor, '- {highlightText}');
    button(tab.containerEl, 'Save default template').click();
    await until(() => h.plugin.settings.noteTemplate === '- {highlightText}');
    assert.equal(modal.contentEl.querySelector('textarea').value, '{note}');
    assert.equal(modal.contentEl.querySelector('.moonreader-preview-controls button[aria-expanded]').dataset.dirty, 'true');

    // Folder collision keeps the existing target unchanged and notifies the user.
    const originalGet = h.app.vault.getAbstractFileByPath;
    h.app.vault.getAbstractFileByPath = path => path === 'Taken.md' ? { path } : originalGet(path);
    modal.contentEl.querySelector('.moonreader-destination button').click();
    let picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    change(h, picker.querySelector('input'), 'Taken');
    picker.querySelector('input').dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => [...h.document.querySelectorAll('.notice')].some(el => /folder with that name/i.test(el.textContent)));
    assert.equal(modal.contentEl.querySelector('.moonreader-destination button').textContent, 'Target.md');
    h.app.vault.getAbstractFileByPath = originalGet;

    // Failed vault.create keeps the previous target and surfaces a notice.
    h.app.vault.create = async () => { throw new Error('disk full'); };
    modal.contentEl.querySelector('.moonreader-destination button').click();
    picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    change(h, picker.querySelector('input'), 'Failed Note');
    picker.querySelector('input').dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await until(() => [...h.document.querySelectorAll('.notice')].some(el => /Operation failed/i.test(el.textContent)));
    assert.equal(modal.contentEl.querySelector('.moonreader-destination button').textContent, 'Target.md');

    assert.equal(modal.contentEl.querySelector('.moonreader-destination button').disabled, false);
    assert.equal(button(modal.modalEl, 'Insert all 1 note').disabled, false);
    assert.equal(h.state.writes, 0);
    tab.hide();
});

test('creating a target blocks shortcuts, clicks and another picker until the new note is ready', async t => {
    const h = await harness(t), modal = await openImport(h);
    const originalCreate = h.app.vault.create, before = h.files.get(h.target);
    const createGate = deferred(), writeGate = deferred();
    h.app.vault.create = async (path, content) => { await createGate.promise; return originalCreate(path, content); };
    chooseMode(h, modal, 'append');
    h.state.beforeWrite = () => writeGate.promise;
    const destination = modal.contentEl.querySelector('.moonreader-destination button');
    const submit = button(modal.modalEl, 'Append all 1 note');
    destination.click();
    const picker = [...h.document.querySelectorAll('[role=dialog]')].at(-1);
    change(h, picker.querySelector('input'), 'Late Note');
    picker.querySelector('input').dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.equal(submit.disabled, true);
    assert.equal(destination.disabled, true);
    assert.equal(modal.contentEl.querySelector('[aria-label="Import mode"]').disabled, true);
    destination.click();
    assert.equal(h.document.querySelectorAll('[role=dialog]').length, 1);
    submit.click();
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assert.equal(h.state.writes, 0);
    assert.equal(modal.contentEl.querySelector('.moonreader-switch-book').disabled, true);
    createGate.resolve();
    await until(() => destination.textContent === 'Late Note.md' && !submit.disabled);
    const created = h.app.vault.getAbstractFileByPath('Late Note.md');
    assert.equal(h.files.get(created), '');
    submit.click();
    assert.equal(modal.contentEl.querySelector('.moonreader-switch-book').disabled, true);
    writeGate.resolve();
    await until(() => !modal.modalEl.isConnected);
    assert.equal(h.files.get(h.target), before);
    assert.match(h.files.get(created), /Highlight/);
    assert.equal(h.state.writes, 1);
});

const importAction = root => root.querySelector('.moonreader-import-actions .mod-cta');

test('conditional templates preview the first actual output and report the same count on replacement', async t => {
    const h = await harness(t);
    h.plugin.settings.noteTemplate = '{#note}{note}{/note}\n';
    const modal = await openImport(h), root = modal.contentEl;
    const notes = ['', ' ', '<BR>', 'One thought'].map((note, i) => ({ ...book.notes[0], id: String(i), note }));
    h.plugin.cache.books = [{ ...book, notes }];
    h.plugin.notify();
    await until(() => !importAction(root).disabled);
    assert.equal(root.querySelector('.moonreader-book-preview').textContent, 'One thought');
    assert.match(root.querySelector('.moonreader-preview-range').textContent, /Preview 1 \/ 1 note/);
    assert.ok(root.querySelector('.moonreader-preview-more').hidden);
    assert.equal(importAction(root).textContent, 'Insert 1 note');
    chooseMode(h, modal, 'overwrite');
    const confirmation = root.querySelector('.moonreader-confirmation');
    assert.match(confirmation.textContent, /Writing 1 note/);
    const confirm = button(confirmation, 'Confirm replacement');
    await until(() => !confirm.disabled);
    confirm.click();
    await until(() => h.document.querySelector('.notice'));
    assert.equal(h.files.get(h.target), '---\ntitle: test\n---\nOne thought\n');
    assert.match(h.document.querySelector('.notice').textContent, /^1 note written/);
});

test('filtered output has consistent collapsed and expanded counts and zero output blocks writing', async t => {
    const h = await harness(t);
    h.plugin.settings.noteTemplate = '{note}';
    const modal = await openImport(h), root = modal.contentEl;
    const notes = ['', 'A', ' ', 'B', 'C', '', 'D'].map(note => ({ ...book.notes[0], note }));
    h.plugin.cache.books = [{ ...book, notes }]; h.plugin.notify();
    const preview = root.querySelector('.moonreader-book-preview');
    await until(() => !importAction(root).disabled);
    assert.equal(preview.textContent, 'ABC');
    assert.equal(importAction(root).textContent, 'Insert 4 notes');
    button(root, 'Show all 4 notes').click();
    await until(() => preview.textContent === 'ABCD');
    assert.match(root.querySelector('.moonreader-preview-range').textContent, /Preview 4 \/ 4 notes/);
    change(h, root.querySelector('textarea'), '{#note}  {/note}\n');
    await until(() => /empty content/i.test(root.querySelector('.moonreader-preview-status').textContent));
    assert.equal(preview.textContent, '');
    assert.ok(importAction(root).disabled);
    assert.ok(root.querySelector('[aria-label="Import mode"]').disabled);
    assert.equal(h.state.writes, 0);
    modal.close();
});

test('invalid field names and mismatched conditionals are flagged in both template editors', async t => {
    const h = await harness(t), modal = await openImport(h), root = modal.contentEl;
    const original = h.plugin.settings.noteTemplate;
    const tab = settings(h), settingsRoot = tab.containerEl;
    button(root, 'Adjust template').click();
    const editor = root.querySelector('textarea');
    for (const [value, error] of [['{highlightTxt}', /Unknown template field/], ['{#note}{note}', /Missing closing tag/], ['{#note}{note}{/chapter}', /Unmatched closing tag/]]) {
        change(h, editor, value);
        assert.match(root.querySelector('.moonreader-preview-status').textContent, error);
        assert.ok(importAction(root).disabled);
        button(root, 'Save as default template').click();
        change(h, settingsRoot.querySelector('textarea'), value);
        assert.match(settingsRoot.querySelector('.moonreader-settings-template').textContent, error);
        button(settingsRoot, 'Save default template').click();
        await h.plugin.saves;
        assert.equal(h.plugin.settings.noteTemplate, original);
        assert.equal(h.state.saves, 0);
    }
    assert.equal(h.state.writes, 0);
    change(h, editor, '{#note}{note}{/note}');
    await until(() => !importAction(root).disabled);
    assert.equal(root.querySelector('.moonreader-book-preview').textContent, 'Thought');
    // A literal placeholder in the book is data. Only the user's template is validated.
    h.plugin.cache.books = [{ ...book, notes: [{ ...book.notes[0], note: '{highlightTxt}' }] }];
    h.plugin.notify();
    await until(() => !importAction(root).disabled);
    assert.equal(root.querySelector('.moonreader-book-preview').textContent, '{highlightTxt}');
    tab.hide(); modal.close();
});

test('template edits disarm replacement immediately and a stale button cannot confirm a newer snapshot', async t => {
    const h = await harness(t), modal = await openImport(h), root = modal.contentEl;
    chooseMode(h, modal, 'overwrite');
    const confirmation = root.querySelector('.moonreader-confirmation');
    const old = button(confirmation, 'Confirm replacement');
    await until(() => !old.disabled);
    button(root, 'Adjust template').click();
    change(h, root.querySelector('textarea'), '{note}');
    assert.equal(confirmation.hidden, true);
    await until(() => !importAction(root).disabled);
    old.click();
    assert.equal(h.state.writes, 0);
    chooseMode(h, modal, 'overwrite');
    const current = button(confirmation, 'Confirm replacement');
    await until(() => !current.disabled);
    old.click();
    assert.equal(h.state.writes, 0);
    current.click();
    await until(() => h.state.writes === 1);
    assert.equal(h.files.get(h.target), '---\ntitle: test\n---\nThought');
});

test('renaming a destination blocks cursor insertion, append and a queued append until reselected', async t => {
    const h = await harness(t), original = h.files.get(h.target);
    for (const mode of ['cursor', 'append', 'queued']) {
        h.target.path = 'Target.md';
        const modal = await openImport(h), root = modal.contentEl;
        if (mode !== 'cursor') chooseMode(h, modal, 'append');
        const rename = () => { h.target.path = 'Archive.md'; };
        if (mode === 'queued') h.state.beforeWrite = rename;
        else rename();
        importAction(root).click();
        await until(() => !!root.querySelector('.moonreader-status').textContent && !importAction(root).disabled);
        assert.match(root.querySelector('.moonreader-status').textContent, /renamed/);
        assert.equal(h.files.get(h.target), original);
        assert.equal(h.state.writes, 0);
        assert.equal(h.plugin.sessionImports.size, 0);
        h.state.beforeWrite = null;
        modal.close();
    }
    const fresh = await openImport(h);
    chooseMode(h, fresh, 'append');
    importAction(fresh.contentEl).click();
    await until(() => h.state.writes === 1);
    assert.match(h.document.querySelector('.notice').textContent, /Archive.md/);
});

test('switching away from the book used to name a new destination asks before writing', async t => {
    const h = await harness(t), modal = await openImport(h, null), root = modal.contentEl;
    const other = { ...book, fileHref: 'other.an', bookName: 'Zebra' };
    h.plugin.cache.books = [book, other]; h.plugin.notify();
    await until(() => !importAction(root).disabled);
    importAction(root).click();
    const create = [...h.document.querySelectorAll('.modal:last-of-type [tabindex]')].find(el => el.textContent.includes('Create note: Synthetic book'));
    assert.ok(create); create.click();
    await until(() => importAction(root).textContent.includes('Append') && !importAction(root).disabled);
    root.querySelector('[title="Zebra"][role="option"]').click();
    await until(() => !importAction(root).disabled);
    assert.match(root.querySelector('.moonreader-warning').textContent, /Synthetic book/);
    importAction(root).click();
    const confirmation = root.querySelector('.moonreader-confirmation');
    assert.match(confirmation.textContent, /created for/);
    modal.inputEl.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    assert.equal(h.state.writes, 0);
    button(confirmation, 'Cancel').click();
    root.querySelector('[title="Synthetic book"][role="option"]').click();
    await until(() => !importAction(root).disabled);
    assert.equal(root.querySelector('.moonreader-warning').textContent, '');
    importAction(root).click();
    await until(() => h.state.writes === 1);
});

test('blockquote cursor insertion separates surrounding prose without changing inline templates', async t => {
    const h = await harness(t);
    const { marked } = await import('marked');
    const position = { line: 0, ch: 5 };
    h.view.editor.getCursor = () => position;
    h.view.editor.replaceRange = (text, pos) => {
        const old = h.files.get(h.target);
        h.files.set(h.target, old.slice(0, pos.ch) + text + old.slice(pos.ch));
    };
    for (const [template, content, expected] of [
        ['> {highlightText}', 'Prior', 'Prior\n\n> Highlight'],
        ['> {highlightText}', 'PriorNext', 'Prior\n\n> Highlight\n\nNext'],
        ['> {highlightText}', 'Prior\nNext', 'Prior\n\n> Highlight\n\nNext'],
        ['> {highlightText}\n', 'PriorNext', 'Prior\n\n> Highlight\n\nNext'],
        ['{highlightText}', 'PriorNext', 'PriorHighlightNext']
    ]) {
        h.files.set(h.target, content);
        h.plugin.sessionImports.clear();
        h.plugin.settings.noteTemplate = template;
        const modal = await openImport(h);
        importAction(modal.contentEl).click();
        assert.equal(h.files.get(h.target), expected);
        if (template.startsWith('>')) assert.match(marked.parse(h.files.get(h.target)), /<blockquote>\s*<p>Highlight<\/p>\s*<\/blockquote>/);
    }
});

test('during refresh the footer identifies cached imports and clears the hint when done', async t => {
    const h = await harness(t), modal = await openImport(h), root = modal.contentEl;
    const footer = root.querySelector('.moonreader-footer');
    assert.doesNotMatch(footer.textContent, /local cache/i);
    h.plugin.syncing = true; h.plugin.notify();
    assert.match(footer.textContent, /local cache/i);
    assert.equal(importAction(root).disabled, false);
    modal.close();
    const reopened = await openImport(h);
    const hint = reopened.contentEl.querySelector('.moonreader-footer > .moonreader-meta');
    assert.match(hint.textContent, /local cache/i);
    assert.equal(hint.hidden, false);
    h.plugin.syncing = false; h.plugin.notify();
    assert.equal(hint.hidden, true);
    assert.doesNotMatch(hint.textContent, /local cache/i);
    reopened.close();
});
