import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./dev-lab.sh', import.meta.url));

async function occupy(port) {
    const server = createServer();
    try {
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        return server;
    } catch (error) {
        server.close();
        throw error;
    }
}

async function release(server) {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

test('persistent OpenSSH lab owns its fixtures, faults and teardown', { skip: process.platform !== 'darwin' }, async () => {
    const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'mobarust-dev-lab-test-')));
    const root = join(scratch, 'mobarust-dev-lab-' + process.getuid());
    const labHome = join(root, 'home');
    const config = join(scratch, 'client.conf');
    const env = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: scratch, HOME: labHome };
    const run = (binary, args, options) => execFileSync(binary, args, { env, encoding: 'utf8', timeout: 8000, stdio: 'pipe', ...options });
    const lab = (...args) => run(script, args);
    const ssh = (...args) => run('/usr/bin/ssh', ['-F', config, ...args]);
    let active;
    try {
        const collision = await occupy(22633);
        try {
            assert.throws(() => lab('start'), /target did not listen|Address already in use/);
            assert.equal(existsSync(root), false);
            await release(await occupy(22631));
            await release(await occupy(22632));
            assert.equal(collision.listening, true);
        } finally {
            await release(collision);
        }

        assert.match(lab('start'), /sessions\.mxtsessions/);
        assert.equal(statSync(root).mode & 0o777, 0o700);
        const key = name => join(root, 'keys', 'mobarust-lab-' + name);
        for (const name of ['ed25519', 'ecdsa', 'rsa', 'encrypted']) {
            assert.equal(statSync(key(name)).mode & 0o777, 0o600);
        }
        assert.equal(statSync(join(root, 'keys/passphrase')).mode & 0o777, 0o600);
        assert.equal(readdirSync(join(labHome, 'files/entries')).length, 2000);
        const sparse = statSync(join(labHome, 'files/sparse.bin'));
        assert.equal(sparse.size, 500_000_000);
        assert.equal(sparse.blocks, 0);
        const bookmarks = readFileSync(join(root, 'sessions.mxtsessions'), 'utf8');
        assert.equal(bookmarks.match(/=#109#/g).length, 200);
        assert.equal(bookmarks.match(/%127\.0\.0\.1%22632%[^%]+%0%0%0%C:/g).length, 40);

        const user = run('/usr/bin/id', ['-un']).trim();
        writeFileSync(config, [
            'Host ordinary\n  Port 22631',
            'Host jump\n  Port 22632',
            'Host target\n  Port 22633\n  ProxyJump jump',
            'Host *',
            '  HostName 127.0.0.1',
            '  User ' + user,
            '  IdentityFile "' + key('ed25519') + '"',
            '  IdentityAgent none',
            '  IdentitiesOnly yes',
            '  UserKnownHostsFile "' + join(root, 'known_hosts') + '"',
            '  GlobalKnownHostsFile /dev/null',
            '  StrictHostKeyChecking yes',
            '  BatchMode yes',
            '  ConnectTimeout 3',
            '',
        ].join('\n'), { mode: 0o600 });
        assert.equal(ssh('ordinary', 'printf "%s\\n" "$HOME" "$PWD"'), labHome + '\n' + labHome + '\n');
        assert.equal(ssh('target', 'printf routed'), 'routed');
        assert.throws(() => ssh('-W', '127.0.0.1:22635', 'jump'), /administratively prohibited/);
        const request = 'GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n';
        for (let count = 0; count < 2; count++) {
            const response = run('/usr/bin/curl', ['--noproxy', '*', '-fsS', '--max-time', '3', 'http://127.0.0.1:22635']);
            assert.equal(response, 'MobaRust dev lab\n');
        }
        active = spawn('/usr/bin/ssh', ['-F', config, '-W', '127.0.0.1:22635', 'ordinary'], { env, timeout: 5000 });
        const tunnelEnded = once(active, 'exit');
        active.stdin.on('error', () => {});
        active.stdin.write(request);
        let tunneled = false;
        for await (const line of createInterface({ input: active.stdout })) {
            if (line === 'MobaRust dev lab') {
                tunneled = true;
                break;
            }
        }
        active.kill();
        await tunnelEnded;
        assert.ok(tunneled, 'the HTTP response travels through SSH forwarding');

        active = spawn('/usr/bin/ssh', ['-F', config, 'ordinary', 'printf "ready %s\\n" "$$"; while IFS= read -r line; do printf "%s\\n" "$line"; done'], { env });
        const ended = once(active, 'exit', { signal: AbortSignal.timeout(8000) });
        ended.catch(() => {}); // The child is stopped in finally if an earlier assertion fails.
        const lines = createInterface({ input: active.stdout });
        const nextLine = () => once(lines, 'line', { signal: AbortSignal.timeout(5000) }).then(([line]) => line);
        const ready = await nextLine();
        assert.match(ready, /^ready \d+$/);
        lab('freeze', 'ordinary');
        assert.match(lab('status'), /ordinary.*frozen/);
        const echoed = nextLine();
        active.stdin.write('resume-marker\n');
        assert.equal(await Promise.race([echoed, delay(250, 'silent')]), 'silent');
        lab('resume', 'ordinary');
        assert.equal(await echoed, 'resume-marker');
        lab('kill', 'ordinary');
        assert.notEqual((await ended)[0], 0);
        assert.throws(() => ssh('ordinary', 'true'), /Connection refused/);
        lab('restart', 'ordinary');
        assert.equal(ssh('ordinary', 'printf restarted'), 'restarted');
        lab('rekey', 'ordinary');
        assert.throws(() => ssh('ordinary', 'true'), /REMOTE HOST IDENTIFICATION HAS CHANGED/);

        const owned = Array.from(lab('status').matchAll(/PID (\d+)/g), ([, pid]) => Number(pid));
        assert.equal(owned.length, 5);
        lab('stop');
        assert.equal(existsSync(root), false);
        for (const pid of owned) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
        for (const port of [22631, 22632, 22633, 22634, 22635]) await release(await occupy(port));
    } finally {
        if (active && active.exitCode === null && active.signalCode === null) active.kill();
        if (existsSync(root)) lab('stop');
        if (existsSync(config)) unlinkSync(config);
        rmdirSync(scratch);
    }
});
