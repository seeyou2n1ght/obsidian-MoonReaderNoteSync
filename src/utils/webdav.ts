import { requestUrl } from 'obsidian';
import { t, UserError } from '../i18n';
import type { WebDavFolder } from '../settings';

export interface WebDAVFile {
    href: string;
    lastModified: string;
    contentLength: number;
    isCollection: boolean;
}
export function normalizeWebDavUrl(value: string): string {
    try {
        const url = new URL(value.trim());
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
        if (!url.pathname.endsWith('/')) url.pathname += '/';
        return url.href;
    } catch {
        throw new UserError(t('请输入完整的 HTTP(S) WebDAV 目录地址，账号和密码请单独填写。', 'Enter a full HTTP(S) WebDAV folder URL; enter credentials separately.'));
    }
}
export function resolveWebDavFolder(address: string, relativePath: string): WebDavFolder {
    const webDavUrl = normalizeWebDavUrl(address);
    const path = relativePath.trim();
    if (!path) return { webDavUrl, webDavNotePath: '' };

    const parts = path.split('/').filter(Boolean);
    try {
        if (!parts.length || path.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(parts[0]) || /[?#\r\n\t]/.test(path)) throw new Error();
        for (const part of parts) {
            const name = decodeURIComponent(part);
            if (name === '.' || name === '..' || /[/\\]/.test(name)) throw new Error();
        }
    } catch {
        throw new UserError(t('请输入相对目录，不能包含网址或上级目录。留空可直接读取 WebDAV 地址。', 'Enter a relative folder path without a URL or parent directory. Leave it blank to use the WebDAV folder directly.'));
    }

    const url = new URL(webDavUrl);
    const base = url.pathname;
    const tail = base.split('/').slice(-parts.length - 1).join('/');
    url.pathname += parts.join('/') + '/';
    const suffix = url.pathname.slice(base.length);
    // A pasted folder may use %2B for the literal plus sign in .Moon+.
    if (tail.replace(/%2B/gi, '+') === suffix.replace(/%2B/gi, '+')) {
        return { webDavUrl, webDavNotePath: tail };
    }
    return { webDavUrl: url.href, webDavNotePath: suffix };
}

export class WebDAVClient {
    private url: string;
    constructor(url: string, private username: string, private password: string, private signal?: AbortSignal, private timeoutMs = 30_000) {
        this.url = normalizeWebDavUrl(url);
    }
    // Test a draft without persisting credentials.
    static testConnection(url: string, username: string, password: string, signal?: AbortSignal, timeoutMs = 30_000): Promise<WebDAVFile[]> {
        return new WebDAVClient(url, username, password, signal, timeoutMs).getFiles();
    }
    private async request(url: string, method: string) {
        if (new URL(url).origin !== new URL(this.url).origin) {
            throw new UserError(t('服务器返回了其他站点的文件地址，已停止下载。', 'The server returned a file on another site. Download stopped.'));
        }
        const password = this.password;
        if (!password) throw new UserError(t('请填写 WebDAV 密码。', 'Enter your WebDAV password.'));
        const cancelled = () => new UserError(t('连接检查已取消。', 'Connection check cancelled.'));
        if (this.signal?.aborted) throw cancelled();
        let timer: number | undefined;
        let abort: (() => void) | undefined;
        const interruption = new Promise<never>((_, reject) => {
            abort = () => reject(cancelled());
            this.signal?.addEventListener('abort', abort, { once: true });
            timer = window.setTimeout(() => reject(new UserError(t('WebDAV 请求超时，请检查服务器后重试。', 'WebDAV request timed out. Check the server and retry.'))), this.timeoutMs);
        });
        try {
            // requestUrl has no abort API; stop waiting and discard its late response or rejection.
            const pending = requestUrl({ url, method, throw: false, headers: {
                Authorization: 'Basic ' + Buffer.from(this.username + ':' + password).toString('base64'),
                ...(method === 'PROPFIND' ? { Depth: '1' } : {})
            } });
            pending.catch(() => {});
            const response = await Promise.race([pending, interruption]);
            if (response.status < 200 || response.status >= 300) throw Object.assign(new Error('WebDAV request failed'), { status: response.status });
            return response;
        } finally {
            if (timer !== undefined) window.clearTimeout(timer);
            if (abort) this.signal?.removeEventListener('abort', abort);
        }
    }
    async getFiles(): Promise<WebDAVFile[]> {
        const response = await this.request(this.url, 'PROPFIND');
        if (response.status !== 207) throw new UserError(t('服务器未返回 WebDAV 目录。请检查地址是否指向 WebDAV 服务。', 'The server did not return a WebDAV listing. Check the service URL.'));
        const doc = new DOMParser().parseFromString(response.text, 'text/xml');
        if (doc.getElementsByTagNameNS('*', 'parsererror').length || doc.documentElement.localName !== 'multistatus' || doc.documentElement.namespaceURI !== 'DAV:') {
            throw new UserError(t('服务器目录响应无法解析。旧缓存已保留。', 'Cannot parse the server listing. The previous cache is preserved.'));
        }
        const directChildren = (el: Element, name: string) =>
            Array.from(el.children).filter(child => child.namespaceURI === 'DAV:' && child.localName === name);
        const childText = (el: Element, name: string) => directChildren(el, name)[0]?.textContent || '';
        const isOk = (status: string) => /^HTTP\/\d+(?:\.\d+)?\s+200(?:\s|$)/i.test(status.trim());
        // Only direct failures invalidate the listing. Optional properties can have their own 404 propstat.
        const assertComplete = (el: Element) => {
            const unexpectedText = Array.from(el.childNodes).some(node =>
                (node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE) && node.textContent?.trim());
            if (unexpectedText || directChildren(el, 'error').length || directChildren(el, 'status').some(s => !isOk(s.textContent || ''))) {
                throw new UserError(t('服务器未返回完整目录。旧缓存已保留，请重试。', 'The server returned an incomplete listing. Previous cache retained. Retry the refresh.'));
            }
        };
        assertComplete(doc.documentElement);
        const files = new Map<string, WebDAVFile>();
        for (const res of Array.from(doc.documentElement.children).filter(el => el.localName === 'response')) {
            if (res.namespaceURI !== 'DAV:') throw new UserError(t('目录包含无法识别的文件响应。旧缓存已保留。', 'The listing contains an unrecognized file response. The previous cache is preserved.'));
            assertComplete(res);
            const href = childText(res, 'href').trim();
            if (!href) throw new UserError(t('目录中缺少文件地址。旧缓存已保留。', 'A file address is missing from the listing. Previous cache retained.'));
            const props = directChildren(res, 'propstat')
                .filter(p => isOk(childText(p, 'status')))
                .flatMap(p => directChildren(p, 'prop'));
            if (!props.length) throw new UserError(t('部分文件元数据不可读。旧缓存已保留，请检查目录权限后重试。', 'Some file metadata is unavailable. The previous cache is preserved. Check folder permissions and retry.'));
            const property = (name: string) => props.map(p => childText(p, name)).find(Boolean) || '';
            const length = property('getcontentlength');
            const modified = property('getlastmodified');
            const file: WebDAVFile = {
                href: new URL(href, this.url).href,
                lastModified: Number.isFinite(Date.parse(modified)) ? modified : '',
                contentLength: /^\d+$/.test(length) && Number.isSafeInteger(Number(length)) ? Number(length) : -1,
                isCollection: props.some(p => p.getElementsByTagNameNS('DAV:', 'collection').length > 0)
            };
            const previous = files.get(file.href);
            if (previous && (previous.lastModified !== file.lastModified || previous.contentLength !== file.contentLength || previous.isCollection !== file.isCollection)) {
                throw new UserError(t('同一文件返回了冲突的元数据。旧缓存已保留，请重试。', 'The server returned conflicting metadata for one file. Previous cache retained; retry the refresh.'));
            }
            files.set(file.href, file);
        }
        return [...files.values()];
    }
    async getFileBuffer(href: string): Promise<ArrayBuffer> {
        return (await this.request(new URL(href, this.url).href, 'GET')).arrayBuffer;
    }
}
