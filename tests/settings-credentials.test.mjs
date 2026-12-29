import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { harness, button, input, change, until, deferred, openImport, chooseMode, chooseSort, book } from './helpers.mjs';
import { packed, entry, xml, server, connected, submitConnection, passwordInput, settings } from './webdav-helpers.mjs';

test('configuration typing does not save; first save validates HTTP and stores only a keychain reference', async t => {
    const h = await harness(t), dav = await server(t), tab = settings(h);
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'synthetic-test-password');
    assert.equal(h.state.saves, 0); assert.equal(dav.state.requests.length, 0);
    submitConnection(tab).click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(h.state.saves, 1);
    const saved = JSON.parse(await fs.readFile(join(h.vault, h.dir, 'data.json'), 'utf8'));
    assert.equal(h.app.secretStorage.getSecret(saved.secretId), 'synthetic-test-password');
    assert.ok(!JSON.stringify(saved).includes('synthetic-test-password'));
    assert.ok(!('encryptedPass' in saved)); assert.ok(!('keyFilePath' in saved));
    assert.equal(passwordInput(tab).value, '');
    assert.match(saved.secretId, /^moonreader-127-0-0-1-[a-f0-9]{8}$/);
    assert.equal(tab.containerEl.querySelector('.moonreader-credential-name').textContent, saved.secretId);
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, h.plugin.settings.secretId);
    assert.match(tab.containerEl.textContent, /Connection saved/);
    tab.hide();
});

test('a Moon+ Reader root, a full URL and a reloaded connection use one directory and cache', async t => {
    const h = await harness(t), dav = await server(t);
    const root = dav.url + 'backups/MoonReader/', path = 'Apps/Books/.Moon+/Cache/';
    const folder = new URL(root + path).pathname;
    const tab = settings(h);
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, '');
    assert.equal(h.plugin.libraryPhase, 'cached');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), root.slice(0, -1));
    change(h, input(tab.containerEl, 'Username'), 'reader');
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'synthetic-test-password');
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    await h.plugin.refresh();
    assert.deepEqual(dav.state.requests.map(r => [r.method, r.url]), [
        ['PROPFIND', folder], ['PROPFIND', folder], ['GET', folder + 'book%23one.an']
    ]);
    const source = h.plugin.cache.source;
    tab.hide();
    h.plugin.loadData = async () => JSON.parse(await fs.readFile(join(h.vault, h.dir, 'data.json'), 'utf8'));
    await h.plugin.onload(); tab.display();
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, root);
    assert.equal(input(tab.containerEl, 'Relative notes path').value, path);
    assert.equal(h.plugin.cache.books[0].notes[0].note, 'Thought');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), root + path);
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.at(-1).url, folder);
    assert.equal(h.plugin.cache.source, source);
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, root);
    assert.equal(h.plugin.cache.books.length, 1);
    const { webDavUrl, username, secretId } = h.plugin.settings;
    h.plugin.loadData = async () => ({ webDavUrl, username, secretId });
    tab.hide(); await h.plugin.onload(); tab.display();
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, root);
    assert.equal(input(tab.containerEl, 'Relative notes path').value, path);
    assert.equal(h.plugin.cache.source, source);
    assert.equal(h.plugin.cache.books.length, 1);
    tab.hide();
});

test('legacy directories stay direct and advanced path edits only switch caches after a successful save', async t => {
    const h = await harness(t), dav = await server(t);
    const legacy = { webDavUrl: dav.url + 'Books/.Notes/', username: 'reader', secretId: 'old-key' };
    h.secrets.set(legacy.secretId, 'synthetic-test-password');
    h.plugin.loadData = async () => legacy;
    await h.plugin.onload(); await h.plugin.refresh();
    const source = h.plugin.cache.source, tab = settings(h);
    const path = input(tab.containerEl, 'Relative notes path');
    assert.equal(path.value, '');
    assert.equal(h.state.saves, 0);
    assert.equal(dav.state.requests[0].url, '/dav/Books/.Notes/');
    change(h, path, '../invalid');
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.querySelector('.moonreader-status').textContent, /relative folder path/);
    assert.equal(dav.state.requests.length, 2);
    change(h, path, 'Custom/Notes');
    assert.equal(tab.containerEl.querySelector('.moonreader-status').dataset.state, 'dirty');
    dav.state.status = 404;
    submitConnection(tab).click(); assert.equal(path.disabled, true);
    await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.querySelector('.moonreader-status').textContent, /relative notes path under Advanced/);
    assert.equal(h.state.saves, 0); assert.equal(h.plugin.cache.source, source);
    assert.equal(path.value, 'Custom/Notes'); assert.equal(path.disabled, false);
    dav.state.status = 207;
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.at(-1).url, '/dav/Books/.Notes/Custom/Notes/');
    assert.notEqual(h.plugin.cache.source, source); assert.equal(h.plugin.cache.books.length, 0);
    tab.hide(); tab.display();
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, legacy.webDavUrl);
    assert.equal(input(tab.containerEl, 'Relative notes path').value, 'Custom/Notes/');
    change(h, input(tab.containerEl, 'Relative notes path'), '');
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.cache.source, source); assert.equal(h.plugin.cache.books.length, 1);
    assert.equal(h.secretState.writes, 0);
    tab.hide();
});

test('failed connection keeps old settings; hiding the form cancels an in-flight save', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const tab = settings(h), before = JSON.stringify(h.plugin.settings);
    dav.state.status = 403;
    submitConnection(tab).click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(JSON.stringify(h.plugin.settings), before);
    assert.match(tab.containerEl.textContent, /Authentication or access denied/);
    dav.state.status = 207;
    const gate = deferred(); dav.state.beforeList = () => gate.promise;
    const saves = h.state.saves;
    submitConnection(tab).click();
    await until(() => dav.state.requests.length === 2);
    tab.hide(); gate.resolve();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(h.state.saves, saves);
});

test('settings disk failure leaves effective settings unchanged and allows retry', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    h.plugin.loadData = async () => ({ ...h.plugin.settings, insertAction: 'overwrite' });
    await h.plugin.onload();
    assert.equal(h.plugin.settings.insertAction, 'ask');
    const tab = settings(h), before = JSON.stringify(h.plugin.settings);
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url + 'new/');
    h.state.beforeSave = async () => { throw new Error('Controlled settings failure'); };
    const preference = tab.containerEl.querySelector('select[aria-label^="Default import mode"]');
    assert.equal(preference.value, 'ask');
    change(h, preference, 'append', 'change');
    await until(() => preference.value === 'ask');
    assert.equal(JSON.stringify(h.plugin.settings), before);
    submitConnection(tab).click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(JSON.stringify(h.plugin.settings), before);
    assert.equal(submitConnection(tab).disabled, false);
    h.state.beforeSave = null;
    submitConnection(tab).click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.webDavUrl, dav.url + 'new/');
    tab.hide();
});

test('testing draft connection authenticates without saving settings, writing keychain or downloading books', async t => {
    const h = await harness(t), dav = await server(t), tab = settings(h);
    const before = JSON.stringify(h.plugin.settings);
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'synthetic-test-password');
    button(tab.containerEl, 'Test connection').click();
    button(tab.containerEl, 'Test connection').click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(JSON.stringify(h.plugin.settings), before);
    assert.equal(h.state.saves, 0);
    assert.equal(h.secretState.writes, 0);
    assert.deepEqual(dav.state.requests.map(request => request.method), ['PROPFIND']);
    assert.equal(dav.state.authValid, true);
    assert.match(tab.containerEl.textContent, /Connection successful; found 1/);
    assert.notEqual(passwordInput(tab).value, '');
    tab.hide();
});

test('testing saved credentials uses keychain and surfaces access failures without changing settings', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const tab = settings(h), before = JSON.stringify(h.plugin.settings), saves = h.state.saves;
    const keyBefore = new Map(h.secrets);
    dav.state.status = 403;
    button(tab.containerEl, 'Test connection').click();
    await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.textContent, /Authentication or access denied/);
    assert.equal(h.state.saves, saves);
    assert.equal(JSON.stringify(h.plugin.settings), before);
    assert.deepEqual(h.secrets, keyBefore);
    assert.equal(button(tab.containerEl, 'Test connection').disabled, false);
    tab.hide();
});

test('credential save failures never replace the old reference or password; retry commits only a reference', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const before = { ...h.plugin.settings }, oldPassword = h.app.secretStorage.getSecret(before.secretId);
    h.secretState.failWrite = true;
    await assert.rejects(h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true));
    assert.deepEqual(h.plugin.settings, before);
    assert.equal(h.app.secretStorage.getSecret(before.secretId), oldPassword);
    h.secretState.failWrite = false;
    h.state.beforeSave = async () => { throw new Error('Controlled disk failure'); };
    await assert.rejects(h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true));
    assert.deepEqual(h.plugin.settings, before);
    assert.equal(h.app.secretStorage.getSecret(before.secretId), oldPassword);
    assert.ok([...h.secrets].filter(([id]) => id !== before.secretId).every(([, value]) => value === ''));
    h.state.beforeSave = null;
    await h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true);
    assert.notEqual(h.plugin.settings.secretId, before.secretId);
    assert.equal(h.app.secretStorage.getSecret(h.plugin.settings.secretId), 'new-password');
    assert.equal(h.app.secretStorage.getSecret(before.secretId), oldPassword);
    const writes = h.secretState.writes;
    await h.plugin.saveConnection(dav.url + 'other/', 'reader', 'new-password', () => true);
    assert.equal(h.secretState.writes, writes, 'Unchanged credentials must reuse the existing entry');
});

test('settings display legacy credential names without migration, drafts or password disclosure', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const legacyId = 'moonreader-12345678-1234-1234-1234-123456789abc';
    h.secrets.set(legacyId, 'synthetic-test-password');
    h.plugin.settings.secretId = legacyId;
    const tab = settings(h), details = () => tab.containerEl.querySelector('.moonreader-keychain').textContent;
    assert.ok(details().includes(legacyId));
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, h.plugin.settings.secretId);
    assert.ok(!tab.containerEl.textContent.includes('synthetic-test-password'));
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'unsaved-password');
    assert.ok(details().includes(legacyId));
    assert.equal(tab.containerEl.querySelector('.moonreader-credential').hidden, false);
    button(tab.containerEl, 'Cancel creation').click();
    assert.ok(details().includes(legacyId));
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, h.plugin.settings.secretId);
    const writes = h.secretState.writes;
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, legacyId);
    assert.equal(h.secretState.writes, writes);
    h.secrets.delete(legacyId);
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.match(details(), /Password unavailable/);
    h.secretState.unavailable = true;
    tab.hide(); tab.display();
    assert.match(details(), /Password unavailable/);
    h.plugin.settings.secretId = '';
    tab.hide(); tab.display();
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').selectedIndex, -1);
    assert.equal(tab.containerEl.querySelector('.moonreader-credential-name').hidden, true);
    tab.hide();
});

test('new credential names use a bounded server label, omit account and path, and keep old entries', async t => {
    const h = await harness(t);
    await h.plugin.saveConnection('https://NAS.Example.test/private-folder/', 'private-account', 'synthetic-password', () => true);
    const first = h.plugin.settings.secretId;
    assert.match(first, /^moonreader-nas-example-test-[a-f0-9]{8}$/);
    await h.plugin.saveConnection('https://NAS.Example.test/private-folder/', 'private-account', 'replacement-password', () => true);
    assert.notEqual(h.plugin.settings.secretId, first);
    assert.equal(h.secrets.get(first), 'synthetic-password');
    await h.plugin.saveConnection(`https://${'a'.repeat(60)}.test/`, 'private-account', 'synthetic-password', () => true);
    assert.match(h.plugin.settings.secretId, /^moonreader-a{40}-[a-f0-9]{8}$/);
    await h.plugin.saveConnection('http://[::1]/dav/', 'private-account', 'synthetic-password', () => true);
    assert.match(h.plugin.settings.secretId, /^moonreader-1-[a-f0-9]{8}$/);
});

test('choosing and testing an existing credential writes nothing; saving uses its exact reference', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const oldId = h.plugin.settings.secretId, chosen = 'shared-webdav';
    h.secrets.set(chosen, 'synthetic-test-password');
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    const writes = h.secretState.writes, saves = h.state.saves;
    change(h, picker, chosen, 'change');
    assert.equal(h.plugin.settings.secretId, oldId);
    assert.ok(tab.containerEl.querySelector('.moonreader-credential').textContent.includes(oldId));
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.state.saves, saves); assert.equal(h.secretState.writes, writes);
    assert.equal(h.plugin.settings.secretId, oldId);
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, chosen);
    assert.equal(h.secretState.writes, writes);
    assert.ok(tab.containerEl.querySelector('.moonreader-credential').textContent.includes(chosen));
    assert.equal(h.secrets.get(oldId), 'synthetic-test-password');
    const persisted = JSON.parse(await fs.readFile(join(h.vault, h.dir, 'data.json'), 'utf8'));
    assert.equal(persisted.secretId, chosen);
    tab.hide();
});

test('credential modes are exclusive; blank new password cannot fall back, and cancel restores the draft selection', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    h.secrets.set('shared-webdav', 'synthetic-test-password');
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    const existing = tab.containerEl.querySelector('.moonreader-existing-credential');
    const newPassword = tab.containerEl.querySelector('.moonreader-new-password');
    assert.equal(submitConnection(tab).textContent, 'Verify and save connection');
    assert.equal(existing.hidden, false); assert.equal(newPassword.hidden, true);
    assert.equal(passwordInput(tab).disabled, true);
    change(h, picker, 'shared-webdav', 'change');
    button(tab.containerEl, 'New Keychain').click();
    assert.equal(submitConnection(tab).textContent, 'Create Keychain and save connection');
    assert.equal(existing.hidden, true); assert.equal(newPassword.hidden, false);
    assert.equal(picker.disabled, true); assert.equal(passwordInput(tab).disabled, false);
    assert.equal(h.document.activeElement, tab.containerEl.querySelector('input[aria-label="Keychain name"]'));
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.textContent, /Enter your new password/);
    assert.equal(dav.state.requests.length, 0);
    change(h, passwordInput(tab), 'discarded-password');
    button(tab.containerEl, 'Cancel creation').click();
    assert.equal(passwordInput(tab).value, ''); assert.equal(passwordInput(tab).disabled, true);
    assert.equal(existing.hidden, false); assert.equal(newPassword.hidden, true);
    assert.equal(picker.value, 'shared-webdav'); assert.equal(picker.disabled, false);
    assert.equal(submitConnection(tab).textContent, 'Verify and save connection');
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, 'shared-webdav');
    tab.hide();
});

test('credential feedback distinguishes the saved entry from drafts and clears reverted changes', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    h.secrets.set('shared-webdav', 'synthetic-test-password');
    const tab = settings(h), oldId = h.plugin.settings.secretId;
    const status = () => tab.containerEl.querySelector('.moonreader-status');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.ok(!status().textContent.toLowerCase().includes('not saved'));
    button(tab.containerEl, 'New Keychain').click();
    assert.equal(status().dataset.state, 'dirty');
    button(tab.containerEl, 'Cancel creation').click();
    assert.equal(status().dataset.state, 'saved');
    assert.equal(tab.containerEl.querySelector('.moonreader-credential').hidden, true);
    change(h, input(tab.containerEl, 'Username'), 'changed-reader');
    assert.equal(status().dataset.state, 'dirty');
    change(h, input(tab.containerEl, 'Username'), 'reader');
    assert.equal(status().dataset.state, 'saved');
    change(h, tab.containerEl.querySelector('.moonreader-keychain select'), 'shared-webdav', 'change');
    assert.equal(tab.containerEl.querySelector('.moonreader-credential-name').textContent, oldId);
    assert.equal(tab.containerEl.querySelector('.moonreader-credential').hidden, false);
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, 'shared-webdav');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.match(status().textContent, /Changes not saved/);
    assert.equal(h.plugin.settings.secretId, oldId);
    tab.hide();
});

test('failed new password save keeps the draft; retry commits and returns to existing credential mode', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const oldId = h.plugin.settings.secretId, tab = settings(h);
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'replacement-password');
    dav.state.status = 403;
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, oldId);
    assert.equal(passwordInput(tab).value, 'replacement-password');
    assert.equal(tab.containerEl.querySelector('.moonreader-new-password').hidden, false);
    dav.state.status = 207;
    const gate = deferred(); dav.state.beforeList = () => gate.promise;
    submitConnection(tab).click(); await until(() => dav.state.requests.length === 2);
    assert.equal(passwordInput(tab).disabled, true);
    assert.equal(button(tab.containerEl, 'Cancel creation').disabled, true);
    gate.resolve(); await until(() => !h.plugin.connectionSaving);
    assert.notEqual(h.plugin.settings.secretId, oldId);
    assert.equal(h.secrets.get(oldId), 'synthetic-test-password');
    assert.equal(passwordInput(tab).value, ''); assert.equal(passwordInput(tab).disabled, true);
    assert.equal(tab.containerEl.querySelector('.moonreader-new-password').hidden, true);
    assert.equal(tab.containerEl.querySelector('.moonreader-existing-credential').hidden, false);
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, h.plugin.settings.secretId);
    tab.hide();
});

test('selected credential failures preserve the old reference and never modify shared secrets', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const before = { ...h.plugin.settings }, chosen = 'shared-webdav';
    h.secrets.set(chosen, 'synthetic-test-password');
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    change(h, picker, chosen, 'change');
    const writes = h.secretState.writes;
    dav.state.status = 403;
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.deepEqual(h.plugin.settings, before);
    dav.state.status = 207;
    h.state.beforeSave = async () => { throw new Error('Controlled settings failure'); };
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.deepEqual(h.plugin.settings, before);
    h.state.beforeSave = null;
    dav.state.beforeList = async () => { h.secrets.set(chosen, 'changed-during-test'); };
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.deepEqual(h.plugin.settings, before);
    assert.match(tab.containerEl.textContent, /selected credential changed/);
    dav.state.beforeList = null;
    h.secrets.delete(chosen);
    const requests = dav.state.requests.length;
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.length, requests);
    assert.deepEqual(h.plugin.settings, before);
    assert.equal(h.secretState.writes, writes);
    tab.hide();
});

test('closing the form cancels selection; pending validation disables the picker and cancels saving', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const oldId = h.plugin.settings.secretId, chosen = 'shared-webdav';
    h.secrets.set(chosen, 'synthetic-test-password');
    const tab = settings(h);
    change(h, tab.containerEl.querySelector('.moonreader-keychain select'), chosen, 'change');
    tab.hide(); tab.display();
    const picker = tab.containerEl.querySelector('.moonreader-keychain select');
    assert.equal(picker.value, oldId);
    change(h, picker, chosen, 'change');
    const gate = deferred(); dav.state.beforeList = () => gate.promise;
    submitConnection(tab).click(); await until(() => dav.state.requests.length === 1);
    assert.equal(picker.disabled, true);
    tab.hide(); gate.resolve(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, oldId);
    assert.equal(h.state.saves, 1);
});

test('missing or unavailable keychain preserves cache and cancellation performs no credential write', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav); h.plugin.cache.books = [book];
    const cache = h.plugin.cache, writes = h.secretState.writes;
    await h.plugin.saveConnection(dav.url, 'reader', 'unused', () => false);
    assert.equal(h.secretState.writes, writes);
    h.secrets.delete(h.plugin.settings.secretId);
    assert.equal(h.plugin.configured(), false);
    assert.match(h.plugin.connectionStatus(), /password unavailable/);
    await h.plugin.refresh();
    assert.equal(h.plugin.cache, cache); assert.equal(dav.state.requests.length, 0);
    h.secretState.unavailable = true;
    await h.plugin.refresh();
    assert.equal(h.plugin.cache, cache); assert.equal(dav.state.requests.length, 0);
});

test('changing accounts or servers requires a newly entered password before any request', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav); const tab = settings(h), before = { ...h.plugin.settings };
    change(h, input(tab.containerEl, 'Username'), 'another-reader');
    button(tab.containerEl, 'Test connection').click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.length, 0); assert.deepEqual(h.plugin.settings, before);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), 'http://127.0.0.1:1/dav/');
    submitConnection(tab).click();
    await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.length, 0); assert.deepEqual(h.plugin.settings, before);
});

test('connection-only form omits preferences and marks a successful test as not saved', async t => {
    const h = await harness(t), dav = await server(t);
    const tab = new h.MoonReaderWebDAVSettingTab(h.app, h.plugin, () => {}, true);
    tab.display();
    assert.ok(!tab.containerEl.querySelector('textarea')); assert.ok(!tab.containerEl.querySelector('select[aria-label^="Default import mode"]'));
    assert.equal(tab.containerEl.querySelectorAll('input').length, 5);
    const path = input(tab.containerEl, 'Relative notes path');
    assert.equal(path.closest('details').open, false);
    assert.equal(path.value, 'Apps/Books/.Moon+/Cache/');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    button(tab.containerEl, 'New Keychain').click();
    change(h, passwordInput(tab), 'synthetic-test-password');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(tab.containerEl.querySelector('.moonreader-status').dataset.state, 'tested');
    assert.equal(dav.state.requests[0].url, '/dav/Apps/Books/.Moon+/Cache/');
    assert.match(tab.containerEl.textContent, /not saved/i);
    assert.equal(h.secretState.writes, 0); assert.equal(h.state.saves, 0);
    tab.hide();
});

test('list preferences persist, reject invalid limits and recover from a failed save', async t => {
    const h = await harness(t), tab = settings(h);
    const limit = input(tab.containerEl, 'Books shown');
    assert.equal(limit.value, '0');
    change(h, limit, '2'); await until(() => h.plugin.settings.bookListLimit === 2);
    const modal = await openImport(h);
    const order = modal.contentEl.querySelector('button[aria-label="Book order"]');
    assert.ok(modal.contentEl.querySelector('.moonreader-sidebar').contains(order));
    assert.ok(order.compareDocumentPosition(modal.contentEl.querySelector('[role=listbox]')) & h.dom.window.Node.DOCUMENT_POSITION_FOLLOWING);
    assert.ok(!tab.containerEl.querySelector('select[aria-label="Book order"]'));
    chooseSort(h, modal, 'Title, ascending'); await until(() => !order.disabled);
    const saved = JSON.parse(await fs.readFile(join(h.vault, h.dir, 'data.json'), 'utf8'));
    assert.equal(saved.bookListLimit, 2); assert.equal(saved.bookListSort, 'title');
    const saves = h.state.saves;
    for (const invalid of ['-1', '1.5', '', '9007199254740992']) change(h, limit, invalid);
    assert.equal(h.state.saves, saves); assert.equal(h.plugin.settings.bookListLimit, 2);
    h.state.beforeSave = async () => { throw new Error('Controlled preference save failure'); };
    chooseSort(h, modal, 'Backup date, newest first'); await until(() => !order.disabled);
    assert.equal(order.textContent, 'Title ↑'); assert.equal(h.plugin.settings.bookListSort, 'title');
    change(h, limit, '3'); await until(() => limit.value === '2');
    assert.equal(h.plugin.settings.bookListLimit, 2);
    h.state.beforeSave = null;
    change(h, limit, '0'); await until(() => h.plugin.settings.bookListLimit === 0);
    tab.hide();
    modal.close();
});

test('list defaults survive old configurations and invalid persisted preferences', async t => {
    const h = await harness(t);
    for (const data of [{}, { bookListLimit: -1, bookListSort: 'unknown' }, { bookListLimit: 1.5 }, { bookListLimit: '20' }]) {
        h.plugin.loadData = async () => data; await h.plugin.onload();
        assert.equal(h.plugin.settings.bookListLimit, 0); assert.equal(h.plugin.settings.bookListSort, 'backup-date');
    }
    h.plugin.loadData = async () => ({ bookListLimit: 20, bookListSort: 'title' }); await h.plugin.onload();
    assert.equal(h.plugin.settings.bookListLimit, 20); assert.equal(h.plugin.settings.bookListSort, 'title');
});

test('malformed persisted configuration cannot become runtime settings', async t => {
    const h = await harness(t);
    for (const data of [null, [], 'invalid', { webDavUrl: 42, username: {}, secretId: false, insertAction: 'invalid', noteTemplate: [] }]) {
        h.plugin.loadData = async () => data;
        await h.plugin.onload();
        assert.equal(typeof h.plugin.settings.webDavUrl, 'string');
        assert.equal(h.plugin.settings.username, '');
        assert.equal(h.plugin.settings.secretId, '');
        assert.equal(h.plugin.settings.insertAction, 'ask');
        assert.equal(typeof h.plugin.settings.noteTemplate, 'string');
        assert.ok(h.plugin.settings.noteTemplate.trim());
    }
});

test('declarative settings index every editable field without creating UI or saving drafts', async t => {
    const h = await harness(t);
    const tab = new h.MoonReaderWebDAVSettingTab(h.app, h.plugin);
    const definitions = tab.getSettingDefinitions();
    const names = definitions.flatMap(group => group.items || [group]).map(item => item.name);
    assert.ok(names.includes('WebDAV folder URL'));
    assert.ok(names.includes('Relative notes path'));
    assert.ok(names.includes('Username'));
    assert.ok(names.includes('Connection credential'));
    assert.ok(!names.includes('Password or app password'));
    assert.ok(names.includes('Books shown'));
    assert.ok(names.includes('Default import mode'));
    assert.ok(names.includes('Default note template'));
    assert.equal(tab.containerEl.childElementCount, 0);
    assert.equal(h.state.saves, 0); assert.equal(h.secretState.writes, 0);
    h.document.body.append(tab.containerEl); tab.display();
    change(h, input(tab.containerEl, 'Username'), 'unsaved-draft');
    tab.getSettingDefinitions();
    assert.equal(input(tab.containerEl, 'Username').value, 'unsaved-draft');
    tab.hide(); tab.display();
    assert.equal(input(tab.containerEl, 'Username').value, h.plugin.settings.username);
    assert.equal(h.state.saves, 0); tab.hide();
});

test('custom credential names are drafts until saved and use the exact name without replacing the old entry', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const tab = settings(h), oldId = h.plugin.settings.secretId;
    button(tab.containerEl, 'New Keychain').click();
    const name = tab.containerEl.querySelector('input[aria-label="Keychain name"]');
    assert.match(name.value, /^moonreader-127-0-0-1-[a-f0-9]{8}$/);
    assert.equal(name.selectionStart, 0); assert.equal(name.selectionEnd, name.value.length);
    change(h, name, 'moonreader-home-nas'); change(h, passwordInput(tab), 'synthetic-test-password');
    const writes = h.secretState.writes;
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.secretState.writes, writes); assert.equal(h.plugin.settings.secretId, oldId);
    assert.equal(name.value, 'moonreader-home-nas');
    submitConnection(tab).click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.secretId, 'moonreader-home-nas');
    assert.equal(h.secrets.get('moonreader-home-nas'), 'synthetic-test-password');
    assert.equal(h.secrets.get(oldId), 'synthetic-test-password');
    assert.equal(name.value, ''); assert.equal(name.disabled, true);
    tab.hide();
});

test('custom name save failures retain the previous connection and do not clear another writer replacement', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const before = { ...h.plugin.settings };
    h.state.beforeSave = async () => { throw new Error('Controlled disk failure'); };
    await assert.rejects(h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true, undefined, 'moonreader-home-nas'));
    assert.deepEqual(h.plugin.settings, before);
    assert.ok(!h.secrets.get('moonreader-home-nas'));
    h.state.beforeSave = null;
    await h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true, undefined, 'moonreader-home-nas');
    assert.equal(h.plugin.settings.secretId, 'moonreader-home-nas');
    const beforeForeignWrite = { ...h.plugin.settings };
    h.state.beforeSave = async () => {
        h.secrets.set('moonreader-home-nas-2', 'other-writer-password');
        throw new Error('Controlled disk failure');
    };
    await assert.rejects(h.plugin.saveConnection(dav.url, 'reader', 'new-password', () => true, undefined, 'moonreader-home-nas-2'));
    assert.equal(h.secrets.get('moonreader-home-nas-2'), 'other-writer-password');
    assert.deepEqual(h.plugin.settings, beforeForeignWrite);
});

test('settings group the connection fields and keep preference feedback out of connection state', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const tab = settings(h);
    const headings = tab.getSettingDefinitions().filter(item => item.type === 'group').map(item => item.heading);
    assert.deepEqual(headings, ['Backup connection', 'Library display', 'Note insertion', 'Note template']);
    const card = tab.containerEl.querySelector('.moonreader-connection-card');
    assert.ok(card.contains(input(tab.containerEl, 'WebDAV folder URL')));
    assert.ok(card.contains(input(tab.containerEl, 'Username')));
    assert.ok(card.contains(tab.containerEl.querySelector('.moonreader-keychain')));
    assert.ok(card.contains(submitConnection(tab)));
    change(h, input(tab.containerEl, 'Username'), 'draft-reader');
    const status = card.querySelector('.moonreader-status'), before = status.textContent;
    const limit = input(tab.containerEl, 'Books shown');
    change(h, limit, '-1');
    assert.match(limit.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent, /non-negative integer/);
    assert.equal(status.textContent, before); assert.equal(status.dataset.state, 'dirty');
    change(h, limit, '3'); await until(() => h.plugin.settings.bookListLimit === 3);
    assert.equal(limit.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent, 'Saved.');
    assert.equal(status.textContent, before); assert.equal(h.plugin.settings.username, 'reader');
    const mode = tab.containerEl.querySelector('select[aria-label^="Default import mode"]');
    change(h, mode, 'append', 'change'); await until(() => h.plugin.settings.insertAction === 'append');
    assert.equal(mode.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent, 'Saved.');
    assert.equal(status.textContent, before);
    const editor = tab.containerEl.querySelector('.moonreader-settings-template textarea');
    change(h, editor, '');
    button(tab.containerEl, 'Save default template').click();
    assert.match(editor.closest('.moonreader-settings-template').querySelector('.moonreader-preference-feedback').textContent, /cannot be empty/);
    change(h, editor, '{note}');
    button(tab.containerEl, 'Save default template').click(); await until(() => h.plugin.settings.noteTemplate === '{note}');
    assert.equal(editor.closest('.moonreader-settings-template').querySelector('.moonreader-preference-feedback').textContent, 'Default template saved.');
    assert.equal(status.textContent, before);
    tab.hide();
});

test('existing credential list offers only references, refreshes on focus and never exposes passwords', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    assert.deepEqual([...picker.options].map(option => option.value), [h.plugin.settings.secretId]);
    assert.equal(picker.getAttribute('aria-label'), 'Saved Keychains');
    assert.equal(picker.options[0].textContent, h.plugin.settings.secretId);
    assert.equal(tab.containerEl.querySelector('.moonreader-credential').hidden, true);
    h.secrets.set('shared-webdav', 'private-synthetic-password');
    picker.focus();
    assert.ok([...picker.options].some(option => option.value === 'shared-webdav'));
    assert.ok(!tab.containerEl.textContent.includes('private-synthetic-password'));
    assert.ok(!tab.containerEl.textContent.includes('Password readable'));
    assert.deepEqual([...tab.containerEl.querySelector('.moonreader-existing-credential').querySelectorAll('button')].map(button => button.textContent), ['New Keychain']);
    assert.equal(h.state.saves, 1); assert.equal(h.secretState.writes, 1);
    tab.hide();
});

test('reused settings controls after hide report empty selection immediately and can test again', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    const before = { ...h.plugin.settings }, writes = h.secretState.writes;
    tab.hide(); // Native host may retain and reattach these controls without rerendering.
    assert.equal(tab.owner, null);
    change(h, picker, '', 'change');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    const status = tab.containerEl.querySelector('.moonreader-status');
    assert.equal(status.dataset.state, 'error'); assert.match(status.textContent, /No credential selected/);
    assert.equal(dav.state.requests.length, 0); assert.equal(picker.disabled, false);
    assert.equal(tab.saving, false); assert.deepEqual(h.plugin.settings, before); assert.equal(h.secretState.writes, writes);
    change(h, picker, before.secretId, 'change');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(status.dataset.state, 'tested'); assert.equal(dav.state.requests.length, 1);
    tab.hide();
});

test('old credential fields are excluded on load and preferences survive without secret migration', async t => {
    const h = await harness(t);
    h.plugin.loadData = async () => ({ webDavUrl: 'https://fixture.test/dav/', username: 'reader', encryptedPass: 'legacy-ciphertext', keyFilePath: 'unused.key', noteTemplate: '{note}', insertAction: 'append' });
    await h.plugin.onload();
    assert.equal(h.plugin.settings.secretId, '');
    assert.equal(h.plugin.settings.noteTemplate, '{note}');
    assert.equal(h.plugin.settings.insertAction, 'append');
    assert.ok(!('encryptedPass' in h.plugin.settings)); assert.ok(!('keyFilePath' in h.plugin.settings));
    assert.equal(h.secretState.writes, 0); assert.equal(h.state.saves, 0);
});

test('first connection explicitly selects saved Keychains and empty state offers only creation', async t => {
    const h = await harness(t);
    let tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    assert.equal(picker.options.length, 0); assert.equal(picker.hidden, true);
    assert.equal(tab.containerEl.querySelector('.moonreader-selection-hint').textContent, 'No saved Keychains yet');
    assert.equal(tab.containerEl.querySelector('.moonreader-selection-hint').hidden, false);
    button(tab.containerEl, 'New Keychain').click();
    assert.equal(tab.containerEl.querySelector('.moonreader-existing-credential').hidden, true);
    assert.equal(submitConnection(tab).textContent, 'Create Keychain and save connection');
    button(tab.containerEl, 'Cancel creation').click();
    assert.equal(tab.containerEl.querySelector('.moonreader-new-password').hidden, true);
    tab.hide();
    h.secrets.set('home-nas', 'synthetic-password');
    tab = settings(h); picker = tab.containerEl.querySelector('.moonreader-keychain select');
    assert.deepEqual([...picker.options].map(option => option.textContent), ['home-nas']);
    assert.equal(picker.value, ''); assert.equal(picker.selectedIndex, -1);
    assert.equal(tab.containerEl.querySelector('.moonreader-selection-hint').textContent, 'Choose a saved Keychain');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.match(tab.containerEl.querySelector('.moonreader-status').textContent, /No credential selected/);
    change(h, picker, 'home-nas', 'change');
    assert.equal(tab.containerEl.querySelector('.moonreader-selection-hint').hidden, true);
    assert.equal(h.plugin.settings.secretId, ''); assert.equal(h.state.saves, 0); assert.equal(h.secretState.writes, 0);
    tab.hide();
});

test('closing before queued connection commit cancels the save and clears only its new credential', async t => {
    for (const createNew of [false, true]) {
        const h = await harness(t), dav = await server(t); await connected(h, dav);
        const before = { ...h.plugin.settings }, cache = h.plugin.cache;
        const gate = deferred(); let entered = false;
        h.state.beforeSave = async () => { if (!entered) { entered = true; await gate.promise; } };
        const preference = h.plugin.updateSettings({ bookListLimit: 5 }); await until(() => entered);
        const tab = settings(h); change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url + 'new/');
        if (createNew) {
            button(tab.containerEl, 'New Keychain').click();
            change(h, tab.containerEl.querySelector('.moonreader-new-password input[type=text]'), 'queued-new-key');
            change(h, passwordInput(tab), 'synthetic-test-password');
        }
        submitConnection(tab).click();
        await until(() => dav.state.requests.length === 1);
        await new Promise(resolve => setTimeout(resolve, 20));
        tab.hide(); gate.resolve(); await preference; await until(() => !h.plugin.connectionSaving);
        assert.equal(h.plugin.settings.webDavUrl, before.webDavUrl);
        assert.equal(h.plugin.settings.secretId, before.secretId);
        assert.equal(h.plugin.settings.bookListLimit, 5);
        assert.equal(h.plugin.cache, cache); assert.equal(h.state.saves, 2);
        if (createNew) { await until(() => h.secrets.get('queued-new-key') === ''); assert.equal(h.secrets.get('queued-new-key'), ''); }
    }
});

test('a connection commit already writing completes its cache switch after the form closes', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    h.plugin.cache.books = [book]; const oldSource = h.plugin.cache.source;
    const gate = deferred(); let entered = false;
    h.state.beforeSave = async () => { entered = true; await gate.promise; };
    const tab = settings(h); change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url + 'new/');
    submitConnection(tab).click(); await until(() => entered);
    tab.hide(); gate.resolve(); await until(() => !h.plugin.connectionSaving);
    assert.equal(h.plugin.settings.webDavUrl, dav.url + 'new/');
    assert.notEqual(h.plugin.cache.source, oldSource); assert.equal(h.plugin.cache.books.length, 0);
});

test('changing connection identity permits explicitly choosing the sole saved Keychain', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const tab = settings(h), picker = tab.containerEl.querySelector('.moonreader-keychain select');
    const id = h.plugin.settings.secretId, writes = h.secretState.writes;
    change(h, input(tab.containerEl, 'Username'), 'another-reader');
    assert.equal(picker.options.length, 1); assert.equal(picker.selectedIndex, -1);
    assert.equal(tab.containerEl.querySelector('.moonreader-selection-hint').hidden, false);
    change(h, picker, id, 'change');
    button(tab.containerEl, 'Test connection').click(); await until(() => !h.plugin.connectionSaving);
    assert.equal(dav.state.requests.length, 1); assert.equal(h.secretState.writes, writes);
    assert.equal(h.plugin.settings.username, 'reader');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), 'http://127.0.0.1:1/dav/');
    assert.equal(picker.selectedIndex, -1);
    change(h, input(tab.containerEl, 'Username'), 'reader');
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url);
    assert.equal(picker.value, id);
    tab.hide();
});

test('cancelling or closing a check releases its lock and its late completion cannot release a new check', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const originalStatus = h.plugin.status;
    const first = deferred(), second = deferred(); let calls = 0;
    h.WebDAVClient.testConnection = () => ++calls === 1 ? first.promise : second.promise;
    const oldTab = settings(h);
    button(oldTab.containerEl, 'Test connection').click();
    assert.equal(h.plugin.connectionOperation, 'test');
    assert.equal(button(oldTab.containerEl, 'Cancel check').hidden, false);
    const otherTab = settings(h);
    button(otherTab.containerEl, 'Test connection').click();
    assert.match(otherTab.containerEl.querySelector('.moonreader-status').textContent, /Another window is testing/);
    await h.plugin.refresh(); assert.match(h.plugin.status, /being tested/);
    oldTab.hide(); assert.equal(h.plugin.connectionSaving, false); assert.equal(h.plugin.status, originalStatus);
    button(otherTab.containerEl, 'Test connection').click();
    assert.equal(calls, 2); assert.equal(h.plugin.connectionSaving, true);
    first.resolve([]); await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(h.plugin.connectionSaving, true);
    assert.match(otherTab.containerEl.querySelector('.moonreader-status').textContent, /Checking connection/);
    button(otherTab.containerEl, 'Cancel check').click();
    assert.equal(h.plugin.connectionSaving, false);
    assert.match(otherTab.containerEl.querySelector('.moonreader-status').textContent, /Check cancelled/);
    assert.equal(button(otherTab.containerEl, 'Test connection').disabled, false);
    second.resolve([]); await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(otherTab.containerEl.querySelector('.moonreader-status').textContent, /Check cancelled/);
    assert.equal(h.state.saves, 1); otherTab.hide();
});

test('preference feedback belongs to the latest edit across overlapping saves and failures', async t => {
    for (const latestFails of [false, true]) {
        const h = await harness(t), tab = settings(h), gate = deferred(); let calls = 0;
        h.state.beforeSave = async () => {
            const call = ++calls; if (call === 1) await gate.promise;
            if (call === (latestFails ? 2 : 1)) throw new Error('Controlled overlapping save failure');
        };
        const limit = input(tab.containerEl, 'Books shown');
        change(h, limit, '1'); change(h, limit, '10'); gate.resolve();
        const expected = latestFails ? 1 : 10;
        await until(() => h.plugin.settings.bookListLimit === expected && calls === 2);
        await new Promise(resolve => setTimeout(resolve, 10));
        assert.equal(limit.value, String(expected));
        const feedback = limit.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent;
        assert.ok(latestFails ? feedback.includes('Operation failed') : feedback === 'Saved.'); tab.hide();
    }
    const h = await harness(t), tab = settings(h), gate = deferred();
    h.state.beforeSave = () => gate.promise;
    const limit = input(tab.containerEl, 'Books shown'); change(h, limit, '1'); change(h, limit, '');
    gate.resolve(); await until(() => h.plugin.settings.bookListLimit === 1);
    assert.equal(limit.value, '');
    assert.match(limit.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent, /non-negative integer/);
    tab.hide();
});

test('older default-mode failures cannot undo a later successful choice', async t => {
    const h = await harness(t), tab = settings(h), gate = deferred(); let calls = 0;
    h.state.beforeSave = async () => { if (++calls === 1) { await gate.promise; throw new Error('Controlled first failure'); } };
    const mode = tab.containerEl.querySelector('select[aria-label^="Default import mode"]');
    change(h, mode, 'append', 'change'); change(h, mode, 'ask', 'change'); change(h, mode, 'append', 'change');
    gate.resolve(); await until(() => calls === 3 && h.plugin.settings.insertAction === 'append');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(mode.value, 'append');
    assert.equal(mode.closest('.setting-item').querySelector('.moonreader-preference-feedback').textContent, 'Saved.'); tab.hide();
});

test('reopening during a committed connection write stays disabled and then shows the committed identity', async t => {
    const h = await harness(t), dav = await server(t); await connected(h, dav);
    const tab = settings(h), definitions = tab.getSettingDefinitions(), gate = deferred(); let writing = false;
    const render = () => {
        tab.containerEl.empty();
        for (const definition of definitions) {
            const group = new h.host.SettingGroup(tab.containerEl).setHeading(definition.heading || '');
            for (const item of definition.items || []) item.render?.(new h.host.Setting(group.listEl).setName(item.name).setDesc(item.desc || ''), group);
        }
    };
    tab.hide(); render();
    h.state.beforeSave = async () => { writing = true; await gate.promise; };
    change(h, input(tab.containerEl, 'WebDAV folder URL'), dav.url + 'committed/');
    submitConnection(tab).click(); await until(() => writing);
    assert.equal(button(tab.containerEl, 'Cancel check').hidden, true);
    tab.hide(); render();
    assert.equal(h.plugin.connectionSaving, true);
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').disabled, true);
    assert.equal(input(tab.containerEl, 'Username').disabled, true);
    assert.equal(submitConnection(tab).disabled, true);
    gate.resolve(); await until(() => !h.plugin.connectionSaving);
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').value, dav.url + 'committed/');
    assert.equal(input(tab.containerEl, 'WebDAV folder URL').disabled, false);
    assert.equal(tab.containerEl.querySelector('.moonreader-keychain select').value, h.plugin.settings.secretId);
    tab.hide();
});

test('saved connection folds in full settings and partial results expose failure details directly', async t => {
    const h = await harness(t), dav = await server(t);
    await connected(h, dav);
    const tab = settings(h), disclosure = tab.containerEl.querySelector('.moonreader-saved-connection');
    assert.ok(disclosure); assert.equal(disclosure.open, false);
    assert.ok(disclosure.querySelector('summary').textContent.includes('reader'));
    assert.ok(!disclosure.contains(input(tab.containerEl, 'Books shown')));
    dav.state.getStatus = 403; h.plugin.openLibrary(); await until(() => !h.plugin.syncing);
    const root = h.plugin.browser.contentEl;
    const link = root.querySelector('.moonreader-library-toolbar button[aria-expanded]');
    assert.equal(link.hidden, false);
    assert.match(link.textContent, /1 book update failed/);
    link.click();
    assert.equal(link.getAttribute('aria-expanded'), 'true');
    assert.ok(root.querySelector('.moonreader-source').open);
    assert.match(root.querySelector('.moonreader-source-info').textContent, /Authentication or access denied/);
    tab.hide();
});
