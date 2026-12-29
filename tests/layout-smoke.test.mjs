import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { book, harness, until } from './helpers.mjs';

function findChromium() {
    const candidates = [
        process.env.CHROME_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        '/usr/bin/google-chrome',
        '/usr/bin/chromium',
        '/usr/bin/chromium-browser',
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    ].filter(Boolean);
    return candidates.find(path => existsSync(path)) || null;
}

function waitForListeningPort(proc, profileDir, timeoutMs = 20_000) {
    return new Promise((resolve, reject) => {
        let stderr = '';
        let settled = false;
        const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            clearInterval(poll);
            fn(value);
        };
        const timer = setTimeout(() => {
            finish(reject, new Error('Timed out waiting for headless Chrome DevTools port. stderr:\n' + stderr.slice(-1000)));
        }, timeoutMs);
        // On Windows the launcher may exit successfully before Chrome starts, without forwarding stderr.
        // Only read the port from the fresh, isolated profile created by this test.
        const poll = process.platform === 'win32' ? setInterval(async () => {
            try {
                const data = await readFile(join(profileDir, 'DevToolsActivePort'), 'utf8');
                const port = Number(data.split('\n', 1)[0]);
                if (Number.isInteger(port) && port > 0 && port <= 65535) finish(resolve, { host: '127.0.0.1', port });
            } catch (error) {
                if (error.code !== 'ENOENT' && error.code !== 'EBUSY') finish(reject, error);
            }
        }, 100) : undefined;
        proc.stderr.on('data', chunk => {
            stderr += String(chunk);
            const match = stderr.match(/DevTools listening on ws:\/\/(\[[^\]]+\]|[^:/]+):(\d+)\//);
            if (match) finish(resolve, { host: match[1], port: Number(match[2]) });
        });
        proc.once('error', error => finish(reject, error));
        proc.once('exit', (code, signal) => {
            if (process.platform === 'win32' && code === 0) return;
            finish(reject, new Error(`Headless Chrome exited early (code=${code}, signal=${signal}). stderr:\n` + stderr.slice(-1000)));
        });
    });
}

async function waitForPageTarget({ host, port }) {
    for (let i = 0; i < 40; i++) {
        try {
            const res = await fetch(`http://${host}:${port}/json/list`);
            const targets = await res.json();
            const page = targets.find(item => item.type === 'page' && item.webSocketDebuggerUrl);
            if (page) return page.webSocketDebuggerUrl;
            const created = await fetch(`http://${host}:${port}/json/new?about:blank`, { method: 'PUT' });
            if (created.ok) {
                const target = await created.json();
                if (target.webSocketDebuggerUrl) return target.webSocketDebuggerUrl;
            }
        } catch { /* endpoint still warming up */ }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Timed out waiting for headless Chrome page target');
}

async function openCdp(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
        ws.addEventListener('open', resolve, { once: true });
        ws.addEventListener('error', reject, { once: true });
    });
    let nextId = 1;
    const inflight = new Map();
    ws.addEventListener('message', event => {
        const msg = JSON.parse(String(event.data));
        if (msg.id && inflight.has(msg.id)) {
            const { resolve, reject } = inflight.get(msg.id);
            inflight.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message));
            else resolve(msg.result);
        }
    });
    return {
        send(method, params = {}) {
            const id = nextId++;
            return new Promise((resolve, reject) => {
                inflight.set(id, { resolve, reject });
                ws.send(JSON.stringify({ id, method, params }));
            });
        },
        close() {
            // The browser can outlive its launcher. Close the isolated browser before removing its profile.
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ id: ++nextId, method: 'Browser.close' }));
            ws.close();
        }
    };
}

test('CSS layout keeps modal height fixed on preview expand, clips scroll below toolbar, and fixes settings card', async t => {
    const browserPath = findChromium();
    if (!browserPath) { t.skip('No Chromium binary found'); return; }
    const styles = await readFile('styles.css', 'utf8');
    const h = await harness(t);
    h.target.path = 'Reading/' + 'Long-title-'.repeat(10) + 'Target.md';
    const notes = Array.from({ length: 172 }, (_, i) => ({ ...book.notes[0], note: i % 2 ? 'Thought' : '' }));
    h.plugin.cache.books = [{ ...book, bookName: 'Long title '.repeat(20), lastModified: '2026-02-02', notes }];
    const modal = new h.BookSuggestModal(h.app, h.plugin, h.view, () => {});
    modal.open();
    await until(() => modal.contentEl.querySelector('.moonreader-book-preview .markdown-rendered'));
    t.after(() => modal.close());
    const profileDir = await mkdtemp(join(tmpdir(), 'moonreader-layout-'));
    const proc = spawn(browserPath, [
        '--headless=new',
        '--disable-gpu',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-sync',
        '--metrics-recording-only',
        '--mute-audio',
        '--remote-debugging-address=127.0.0.1',
        '--remote-debugging-port=0',
        `--user-data-dir=${profileDir}`,
        'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    let cdp = null;
    t.after(async () => {
        cdp?.close();
        await new Promise(resolve => setTimeout(resolve, 150));
        if (proc.exitCode === null) proc.kill();
        proc.stderr.destroy();
        await rm(profileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 });
    });

    const endpoint = await waitForListeningPort(proc, profileDir);
    const wsUrl = await waitForPageTarget(endpoint);
    cdp = await openCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        :root {
            --background-primary: #1e1e24;
            --background-secondary: #18181d;
            --background-modifier-border: #33343d;
            --background-modifier-border-hover: #4a4c58;
            --background-modifier-hover: #2a2b34;
            --background-modifier-active-hover: #323442;
            --background-modifier-error: #7a2323;
            --interactive-accent: #e05252;
            --text-normal: #e8e8ee;
            --text-muted: #9899a6;
            --text-accent: #e05252;
            --text-warning: #e0a040;
            --text-error: #e05252;
            --text-success: #50b878;
            --radius-s: 4px;
            --radius-m: 8px;
            --font-ui-small: 13px;
            --font-ui-smaller: 12px;
            --font-monospace: monospace;
        }
        * { box-sizing: border-box; }
        button { white-space: nowrap; padding: 5px 10px; }
        .modal { padding: 20px; }
        body { margin: 0; background: #141418; color: var(--text-normal); font-family: sans-serif; }
        /* Simulate Obsidian 1.15 setting-item separator rule */
        .setting-item { display: flex; align-items: center; padding: 12px 0; }
        .setting-item + .setting-item { border-top: 1px solid var(--background-modifier-border); }
        ${styles}
    </style></head><body>
        ${modal.modalEl.outerHTML}
        <div class="moonreader-settings moonreader-connection-group" style="width: 680px; margin-top: 24px;">
            <div class="moonreader-connection-card">
                <div class="setting-item moonreader-connection-field moonreader-connection-url"><div class="setting-item-info">URL</div><div class="setting-item-control"><input type="text"></div></div>
                <div class="setting-item moonreader-connection-field" id="username-item"><div class="setting-item-info">Username</div><div class="setting-item-control"><input type="text"></div></div>
                <div class="setting-item moonreader-keychain"><div class="setting-item-info">Keychain</div><div class="setting-item-control"></div></div>
                <div class="setting-item moonreader-connection-actions"><div class="setting-item-control"></div></div>
            </div>
        </div>
    </body></html>`;

    await cdp.send('Page.setDocumentContent', { frameId: (await cdp.send('Page.getFrameTree')).frameTree.frame.id, html });

    const evalJs = async expression => {
        const res = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
        if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
        return res.result.value;
    };

    const desktop = await evalJs(`(() => {
        const notes = document.querySelector('.moonreader-book-preview .markdown-rendered');
        notes.innerHTML = Array.from({ length: 3 }, (_, i) => '<blockquote>Note ' + i + '</blockquote>').join('');
        const modal = document.querySelector('.moonreader-library');
        const h3 = modal.getBoundingClientRect().height;
        notes.innerHTML = Array.from({ length: 172 }, (_, i) => '<blockquote>Note ' + i + ' line text</blockquote>').join('');
        document.querySelector('.moonreader-preview-more').hidden = true;
        const h172 = modal.getBoundingClientRect().height;
        const body = document.querySelector('.moonreader-reading-body');
        const toolbar = document.querySelector('.moonreader-preview-toolbar');
        const reading = document.querySelector('.moonreader-reading');
        body.scrollTop = 400;
        const tRect = toolbar.getBoundingClientRect();
        const bRect = body.getBoundingClientRect();
        const rRect = reading.getBoundingClientRect();
        const card = document.querySelector('.moonreader-connection-card');
        const urlEl = document.querySelector('.moonreader-connection-url');
        const userEl = document.getElementById('username-item');
        return {
            h3, h172,
            scrollTop: body.scrollTop,
            toolbarBottom: tRect.bottom,
            bodyTop: bRect.top,
            toolbarWidth: tRect.width,
            readingWidth: rRect.width,
            modalOverflowX: modal.scrollWidth > modal.clientWidth,
            bodyOverflowX: body.scrollWidth > body.clientWidth,
            urlWidth: urlEl.getBoundingClientRect().width,
            cardInnerWidth: card.clientWidth - 36,
            usernameBorderTop: getComputedStyle(userEl).borderTopWidth
        };
    })()`);

    assert.equal(desktop.h3, desktop.h172, 'Modal height must stay stable between 3 and 172 notes');
    assert.ok(desktop.scrollTop > 0, 'Reading body must scroll independently');
    assert.ok(desktop.toolbarBottom <= desktop.bodyTop + 1, 'Toolbar must never overlap the scrolled reading body');
    assert.ok(Math.abs(desktop.toolbarWidth - desktop.readingWidth) <= 1, 'Toolbar must span the full reading pane width');
    assert.equal(desktop.modalOverflowX, false);
    assert.equal(desktop.bodyOverflowX, false);
    assert.ok(desktop.urlWidth >= desktop.cardInnerWidth - 2, 'WebDAV URL field must span full connection card width');
    assert.equal(desktop.usernameBorderTop, '0px', 'Username field must not show a stray top divider');

    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 500, height: 700, deviceScaleFactor: 1, mobile: false });
    const narrow = await evalJs(`(() => {
        const modal = document.querySelector('.moonreader-library');
        const sw = document.querySelector('.moonreader-switch-book');
        const sidebar = document.querySelector('.moonreader-sidebar');
        return {
            switchDisplay: getComputedStyle(sw).display,
            sidebarDisplay: getComputedStyle(sidebar).display,
            modalOverflowX: modal.scrollWidth > modal.clientWidth
        };
    })()`);
    assert.equal(narrow.switchDisplay, 'block');
    assert.equal(narrow.sidebarDisplay, 'none');
    assert.equal(narrow.modalOverflowX, false);
    for (const [width, height] of [[500, 700], [360, 640], [550, 380]]) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        const compact = await evalJs(`(() => {
            const workspace = document.querySelector('.moonreader-workspace');
            const footer = document.querySelector('.moonreader-footer');
            const sidebar = document.querySelector('.moonreader-sidebar');
            const body = document.querySelector('.moonreader-reading-body');
            const results = {
                bodyHeight: body.clientHeight,
                overflow: ['.modal-content', '.moonreader-preview-toolbar', '.moonreader-import-actions'].filter(selector => {
                    const el = document.querySelector(selector);
                    return el.scrollWidth > el.clientWidth + 1;
                }),
                hasFooter: footer.clientHeight > 0
            };
            workspace.dataset.picker = 'open';
            results.picker = sidebar.clientWidth > 0 && !footer.clientHeight && !body.clientHeight;
            workspace.dataset.empty = 'true';
            results.noBooks = !sidebar.clientWidth && document.querySelector('.moonreader-reading').clientWidth > 0;
            workspace.dataset.empty = 'false';
            workspace.dataset.picker = 'closed';
            return results;
        })()`);
        assert.deepEqual(compact.overflow, [], 'No horizontal clipping at ' + width);
        assert.ok(compact.hasFooter && compact.bodyHeight > 60, 'Preview and actions at ' + width);
        assert.ok(compact.picker, 'Only the picker should be visible while browsing');
        assert.ok(compact.noBooks, 'Empty library guidance should stay visible');
    }

    // Keep the normal layout assertions above and also check the extra line during a refresh.
    h.plugin.syncing = true;
    h.plugin.notify();
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false });
    const cached = await evalJs(`(() => {
        document.querySelector('.moonreader-library').outerHTML = ${JSON.stringify(modal.modalEl.outerHTML)};
        const footer = document.querySelector('.moonreader-footer');
        return {
            hint: footer.querySelector('.moonreader-meta').clientHeight > 0,
            preview: document.querySelector('.moonreader-reading-body').clientHeight,
            overflow: footer.scrollWidth > footer.clientWidth + 1
        };
    })()`);
    assert.ok(cached.hint && cached.preview > 60, 'Cached import guidance and preview should remain visible');
    assert.equal(cached.overflow, false, 'The refresh hint should fit the narrow footer');
});
