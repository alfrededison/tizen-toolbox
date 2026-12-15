'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const https = require('https');
const forge = require('node-forge');
const fetchLite = require('../packages/fetch-lite');
const { resolveGitHubRelease } = fetchLite;

const asset = (name) => ({ name, browser_download_url: 'https://dl/' + name, size: 1000 });
const found = (name) => ({ name, url: 'https://dl/' + name, size: 1000 });

// Releases newest first, like the GitHub API.
function fakeGitHub(releases, latestTag) {
    const server = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'application/json');
        if (req.url === '/repos/me/tools/releases/latest') {
            return res.end(JSON.stringify(releases.find((r) => r.tag_name === latestTag)));
        }
        if (req.url === '/repos/me/tools/releases?per_page=30') return res.end(JSON.stringify(releases));
        res.statusCode = 404;
        res.end('{}');
    });
    return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((c) => server.close(c)) })));
}

test('owner/repo uses the Latest release; owner/repo:name finds the newest release with that package', async (t) => {
    const gh = await fakeGitHub([
        { tag_name: 'ytmod-v0.3.0-rc1', prerelease: true, assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'ytmod-v0.2.0', assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'v1.0.1', assets: [asset('notes.txt'), asset('installer-unsigned.wgt')] },
        { tag_name: 'ytmod-v0.1.1', assets: [asset('ytmod-unsigned.wgt')] },
        { tag_name: 'v1.0.0', assets: [asset('installer-unsigned.wgt'), asset('ytmod-unsigned.wgt')] }
    ], 'v1.0.1');
    process.env.TBOX_GITHUB_API = gh.url;
    t.after(async () => { delete process.env.TBOX_GITHUB_API; await gh.close(); });

    assert.deepStrictEqual(await resolveGitHubRelease('me/tools'), { repo: 'me/tools', tag: 'v1.0.1', assets: [found('installer-unsigned.wgt')] });
    assert.deepStrictEqual(await resolveGitHubRelease('me/tools:YTMOD'), { repo: 'me/tools', tag: 'ytmod-v0.2.0', assets: [found('ytmod-unsigned.wgt')] });
    assert.strictEqual((await resolveGitHubRelease('me/tools:installer')).tag, 'v1.0.1');
    await assert.rejects(resolveGitHubRelease('me/tools:jellyfin'), /No release of me\/tools has a \.wgt\/\.tpk matching "jellyfin" \(found: ytmod-unsigned\.wgt, installer-unsigned\.wgt\)/);
    await assert.rejects(resolveGitHubRelease('not a repo'), /Expected owner\/repo/);
});

test('several packages in a release are all returned, none picked', async (t) => {
    const gh = await fakeGitHub([
        { tag_name: 'v3-tv', assets: [asset('other.wgt')] },
        { tag_name: 'v2', assets: [asset('notes.txt'), asset('tv.wgt'), asset('androidtv.wgt'), asset('tv-debug.tpk'), asset('App.wgt'), asset('app.wgt')] }
    ], 'v2');
    process.env.TBOX_GITHUB_API = gh.url;
    t.after(async () => { delete process.env.TBOX_GITHUB_API; await gh.close(); });
    const names = async (spec) => (await resolveGitHubRelease(spec)).assets.map((a) => a.name);

    assert.deepStrictEqual(await names('me/tools'), ['tv.wgt', 'androidtv.wgt', 'tv-debug.tpk', 'App.wgt', 'app.wgt']);
    assert.deepStrictEqual(await names('me/tools:tv'), ['tv.wgt', 'androidtv.wgt', 'tv-debug.tpk']);
    assert.deepStrictEqual(await names('me/tools:debug'), ['tv-debug.tpk']);
    // A full file name means that file, even when other names contain it.
    assert.deepStrictEqual(await names('me/tools:TV.wgt'), ['tv.wgt']);
    // Names that differ only in case: the one typed, or both when neither is.
    assert.deepStrictEqual(await names('me/tools:App.wgt'), ['App.wgt']);
    assert.deepStrictEqual(await names('me/tools:app.wgt'), ['app.wgt']);
    assert.deepStrictEqual(await names('me/tools:APP.wgt'), ['App.wgt', 'app.wgt']);
});

// An HTTPS server with a certificate nobody signed. `redirects` maps a path
// to the address it redirects to.
function startSelfSignedSite(files, redirects = {}) {
    const keys = forge.pki.rsa.generateKeyPair(2048);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = '01';
    cert.validity.notBefore = new Date(Date.now() - 86400000);
    cert.validity.notAfter = new Date(Date.now() + 86400000);
    const name = [{ name: 'commonName', value: 'localhost' }];
    cert.setSubject(name);
    cert.setIssuer(name);
    cert.setExtensions([{ name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] }]);
    cert.sign(keys.privateKey, forge.md.sha256.create());
    const pem = forge.pki.certificateToPem(cert);
    const server = https.createServer({ key: forge.pki.privateKeyToPem(keys.privateKey), cert: pem }, (req, res) => {
        if (redirects[req.url]) { res.writeHead(302, { Location: redirects[req.url] }); return res.end(); }
        if (files[req.url] === undefined) { res.statusCode = 404; return res.end('not found'); }
        res.end(files[req.url]);
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
        url: `https://localhost:${server.address().port}`,
        pem,
        close: () => new Promise((r) => { server.close(r); server.closeAllConnections && server.closeAllConnections(); })
    })));
}

test('download: size cap per call, and the GitHub API address can be pointed elsewhere', async (t) => {
    const server = http.createServer((req, res) => res.end('x'.repeat(5000)));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => new Promise((r) => server.close(r)));
    const url = `http://127.0.0.1:${server.address().port}/file`;
    assert.strictEqual((await fetchLite.download(url, {})).length, 5000);
    assert.strictEqual((await fetchLite.download(url, { maxBytes: 5000 })).length, 5000);
    await assert.rejects(fetchLite.download(url, { maxBytes: 4999 }), /larger than 4999 bytes/);

    const before = process.env.TBOX_GITHUB_API;
    t.after(() => { if (before === undefined) delete process.env.TBOX_GITHUB_API; else process.env.TBOX_GITHUB_API = before; });
    delete process.env.TBOX_GITHUB_API;
    assert.strictEqual(fetchLite.githubApi('/repos/a/b'), 'https://api.github.com/repos/a/b');
    process.env.TBOX_GITHUB_API = 'http://127.0.0.1:9';
    assert.strictEqual(fetchLite.githubApi('/repos/a/b'), 'http://127.0.0.1:9/repos/a/b');
});

test('download: a certificate that cannot be checked is retried without verification, unless strictTls', async (t) => {
    const plain = http.createServer((req, res) => res.end('plain'));
    await new Promise((r) => plain.listen(0, '127.0.0.1', r));
    const site = await startSelfSignedSite({ '/file': 'content' }, { '/down': `http://127.0.0.1:${plain.address().port}/file` });
    t.after(() => Promise.all([site.close(), new Promise((r) => plain.close(r))]));

    // For TVs with outdated root certificates: say so and go on.
    const said = [];
    assert.strictEqual((await fetchLite.download(site.url + '/file', {}, (m) => said.push(m))).toString(), 'content');
    assert.match(said.join('\n'), /without verification/i);
    assert.strictEqual((await fetchLite.download(site.url + '/file')).toString(), 'content', 'also with no options at all');

    await assert.rejects(fetchLite.download(site.url + '/file', { strictTls: true }), /self.signed|certificate/i);

    // With the certificate trusted, strictTls downloads, but does not follow
    // a redirect from https down to http; other downloads still do.
    const before = https.globalAgent.options.ca;
    https.globalAgent.options.ca = [site.pem];
    t.after(() => { https.globalAgent.options.ca = before; });
    assert.strictEqual((await fetchLite.download(site.url + '/file', { strictTls: true })).toString(), 'content');
    await assert.rejects(fetchLite.download(site.url + '/down', { strictTls: true }), /redirect from https to http:/);
    assert.strictEqual((await fetchLite.download(site.url + '/down', {})).toString(), 'plain');
});
