/**
 * moq — basic integration tests (simplified)
 */

const http = require('http');
const { readFileSync, existsSync } = require('fs');
const path = require('path');
const assert = require('assert');

// Test utilities
function request(method, pathStr, port, body = null, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port,
      path: pathStr,
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders
      }
    };
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// Test runner
async function runTests() {
  console.log('🧪 Running moq tests...');
  const port = 3333;
  const mocksDir = path.join(__dirname, '..', 'mocks');

  // Start server
  const MoqServer = require('../src/index');

  // Unit tests for _trimTrailingSlashes
  const moqInstance = new MoqServer({ port, mocksDir, noReload: true });
  assert.strictEqual(moqInstance._trimTrailingSlashes('/'), '/');
  assert.strictEqual(moqInstance._trimTrailingSlashes('///'), '/');
  assert.strictEqual(moqInstance._trimTrailingSlashes(''), '');
  assert.strictEqual(moqInstance._trimTrailingSlashes('/api/users/'), '/api/users');
  assert.strictEqual(moqInstance._trimTrailingSlashes('/api/users'), '/api/users');
  console.log('✅ Unit tests for _trimTrailingSlashes passed');

  const server = moqInstance;
  const httpServer = server.app.listen(port, () => console.log(`🚀 Test server on :${port}`));

  // Wait for server startup
  await new Promise(r => setTimeout(r, 500));

  let passed = 1, failed = 0; // _trimTrailingSlashes passed

  // Test 1: health
  try {
    const h = await request('GET', '/_health', port);
    if (h.status === 200 && h.body.status === 'ok') {
      console.log('✅ Health check');
      passed++;
    } else {
      console.log('❌ Health check failed', h);
      failed++;
    }
  } catch (e) {
    console.log('❌ Health check error', e);
    failed++;
  }

  // Test 2: mock served
  try {
    if (!require('fs').existsSync(path.join(mocksDir, 'api'))) {
      require('fs').mkdirSync(path.join(mocksDir, 'api'), { recursive: true });
    }
    require('fs').writeFileSync(path.join(mocksDir, 'api', 'users.json'), JSON.stringify({ users: [] }));
    server.reloadMocks();
    const r = await request('GET', '/api/users', port);
    if (r.status === 200 && r.body && r.body.users) {
      console.log('✅ Mock GET /api/users');
      passed++;
    } else {
      console.log('❌ Mock GET failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ Mock GET error', e);
    failed++;
  }

  // Test 3: 404 fallback without custom 404.json
  try {
    const r = await request('GET', '/unknown', port);
    if (r.status === 404 && r.body && r.body.error === 'Not found') {
      console.log('✅ 404 response (default)');
      passed++;
    } else {
      console.log('❌ 404 (default) failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ 404 (default) error', e);
    failed++;
  }

  // Test 4: 404 fallback with custom 404.json
  try {
    const fs = require('fs');
    fs.writeFileSync(path.join(mocksDir, '404.json'), JSON.stringify({ custom: "404", message: "Page not found" }));
    server.reloadMocks(); // Manually trigger reload

    const r = await request('GET', '/unknown2', port);
    if (r.status === 404 && r.body && r.body.custom === '404') {
      console.log('✅ 404 response (custom 404.json)');
      passed++;
    } else {
      console.log('❌ 404 (custom 404.json) failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ 404 (custom 404.json) error', e);
    failed++;
  } finally {
    const fs = require('fs');
    if (fs.existsSync(path.join(mocksDir, '404.json'))) {
      fs.unlinkSync(path.join(mocksDir, '404.json'));
    }
    server.reloadMocks(); // reset
  }

  // Test 5: dynamic route mock served
  if (process.platform === 'win32') {
    console.log('⏭️ Dynamic Mock GET skipped on Windows (colons in filenames unsupported on NTFS)');
  } else {
    try {
      if (!require('fs').existsSync(path.join(mocksDir, 'api', 'users'))) {
        require('fs').mkdirSync(path.join(mocksDir, 'api', 'users'), { recursive: true });
      }
      require('fs').writeFileSync(path.join(mocksDir, 'api', 'users', ':id.json'), JSON.stringify({ id: 123 }));
      server.reloadMocks();
      const r = await request('GET', '/api/users/123', port);
      if (r.status === 200 && r.body && r.body.id === 123) {
        console.log('✅ Dynamic Mock GET /api/users/123');
        passed++;
      } else {
        console.log('❌ Dynamic Mock GET failed', r);
        failed++;
      }
    } catch (e) {
      console.log('❌ Dynamic Mock GET error', e);
      failed++;
    }
  }

  // Test 5.1: dynamic route specificity priority
  if (process.platform === 'win32') {
    console.log('⏭️ Dynamic Mock specificity skipped on Windows (colons in filenames unsupported on NTFS)');
  } else {
    try {
      const fs = require('fs');
      if (!require('fs').existsSync(path.join(mocksDir, 'api', ':type'))) {
        require('fs').mkdirSync(path.join(mocksDir, 'api', ':type'), { recursive: true });
      }
      require('fs').writeFileSync(path.join(mocksDir, 'api', ':type', ':id.json'), JSON.stringify({ wildcard: true }));
      server.reloadMocks();

      if (!require('fs').existsSync(path.join(mocksDir, 'api', 'users'))) {
        require('fs').mkdirSync(path.join(mocksDir, 'api', 'users'), { recursive: true });
      }
      require('fs').writeFileSync(path.join(mocksDir, 'api', 'users', ':id.json'), JSON.stringify({ id: 123 }));
      server.reloadMocks();
      const r = await request('GET', '/api/users/123', port);
      if (r.status === 200 && r.body && r.body.id === 123 && !r.body.wildcard) {
        console.log('✅ Dynamic Mock specificity matches exact over wildcard');
        passed++;
      } else {
        console.log('❌ Dynamic Mock specificity failed', r);
        failed++;
      }
    } catch (e) {
      console.log('❌ Dynamic Mock specificity error', e);
      failed++;
    } finally {
      const fs = require('fs');
      require('fs').rmSync(path.join(mocksDir, 'api', ':type'), { recursive: true, force: true });
      server.reloadMocks();
    }
  }

  // Test 6: URL decoding and traversal prevention
  try {
    const r = await request('GET', '/api/%252E%252E/secret', port);
    if (r.status === 404 && r.body && r.body.error === 'Not found') {
      console.log('✅ URL traversal prevention');
      passed++;
    } else {
      console.log('❌ URL traversal prevention failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ URL traversal prevention error', e);
    failed++;
  }

  // Test 7: Triple-encoded URL traversal prevention
  try {
    const r = await request('GET', '/api/%2525252E%2525252E/secret', port);
    if (r.status === 404 && r.body && r.body.error === 'Not found') {
      console.log('✅ Triple-encoded URL traversal prevention');
      passed++;
    } else {
      console.log('❌ Triple-encoded URL traversal prevention failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ Triple-encoded URL traversal prevention error', e);
    failed++;
  }

  // Test 8: Trailing slash route caching mapping
  try {
    if (!require('fs').existsSync(path.join(mocksDir, 'api'))) require('fs').mkdirSync(path.join(mocksDir, 'api'), { recursive: true });
    require('fs').writeFileSync(path.join(mocksDir, 'api', 'users.json'), JSON.stringify({ users: [] }));
    server.reloadMocks();
    const r1 = await request('GET', '/api/users/', port);
    const r2 = await request('GET', '/api/users/', port); // Should hit cache without trimming
    if (r1.status === 200 && r1.body && r1.body.users && r2.status === 200 && r2.body && r2.body.users) {
      console.log('✅ Trailing slash route caching');
      passed++;
    } else {
      console.log('❌ Trailing slash route caching failed', r1, r2);
      failed++;
    }
  } catch (e) {
    console.log('❌ Trailing slash route caching error', e);
    failed++;
  }

  try {
    const fs = require("fs");
    require('fs').writeFileSync(path.join(mocksDir, ".json"), JSON.stringify({ root: true }));
    server.reloadMocks();
    const r = await request("GET", "/", port);
    if (r.status === 200 && r.body && r.body.root) {
      console.log("✅ Root mock GET /");
      passed++;
    } else {
      console.log("❌ Root mock GET failed", r);
      failed++;
    }
  } catch (e) {
    console.log("❌ Root mock GET error", e);
    failed++;
  } finally {
    const fs = require("fs");
    if (require('fs').existsSync(path.join(mocksDir, ".json"))) {
      require('fs').unlinkSync(path.join(mocksDir, ".json"));
    }
    server.reloadMocks();
  }



  // Test 9: explicit non-GET routing (e.g. POST-api/users.json)
  try {
    if (!require('fs').existsSync(path.join(mocksDir, 'POST-api'))) require('fs').mkdirSync(path.join(mocksDir, 'POST-api'), { recursive: true });
    require('fs').writeFileSync(path.join(mocksDir, 'POST-api', 'users.json'), JSON.stringify({ postSuccess: true }));
    server.reloadMocks();
    const r = await request('POST', '/api/users', port);
    if (r.status === 200 && r.body && r.body.postSuccess) {
      console.log('✅ Explicit POST mock /api/users');
      passed++;
    } else {
      console.log('❌ Explicit POST mock failed', r);
      failed++;
    }
  } catch (e) {
    console.log('❌ Explicit POST mock error', e);
    failed++;
  }

  // Test 10: Proxy double-slash prevention
  try {
    const targetServer = http.createServer((req, res) => {
      res.end(req.url);
    }).listen(0);

    await new Promise(r => targetServer.on('listening', r));
    const targetPort = targetServer.address().port;

    const proxyServer = new MoqServer({ port: 0, mocksDir: path.join(__dirname, 'empty-mocks'), proxy: true, proxyTarget: `http://localhost:${targetPort}/` });
    const proxyHttpServer = await new Promise(r => {
      const s = proxyServer.app.listen(0, function() {
        proxyServer.port = this.address().port;
        r(s);
      });
    });

    const res = await new Promise(r => http.get(`http://localhost:${proxyServer.port}/api/users`, r));
    let data = '';
    res.on('data', c => data += c);
    res.on('end', () => {
      if (data === '/api/users') {
        console.log('✅ Proxy double-slash prevention');
        passed++;
      } else {
        console.log('❌ Proxy double-slash prevention failed. Expected /api/users, got:', data);
        failed++;
      }
      targetServer.close();
      proxyHttpServer.close();
    });

    await new Promise(r => res.on('end', r));
  } catch (e) {
    console.log('❌ Proxy double-slash prevention error', e);
    failed++;
  }

  // Test 11: CLI entrypoint --help
  try {
    const cp = require('child_process');
    const cliPath = path.join(__dirname, '..', 'bin', 'cli.js');
    const stdout = cp.execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
    if (stdout.includes('--port') && stdout.includes('--dir') && stdout.includes('--no-reload') && stdout.includes('proxyUrl')) {
      console.log('✅ CLI entrypoint --help');
      passed++;
    } else {
      console.log('❌ CLI entrypoint --help output missing options', stdout);
      failed++;
    }
  } catch (e) {
    console.log('❌ CLI entrypoint --help error', e);
    failed++;
  }

  // Test 12: CLI entrypoint --no-reload flag
  try {
    const cp = require('child_process');
    const fs = require('fs');
    const { parseArgs } = require('../bin/cli.js');

    // Verify option parsing
    assert.strictEqual(parseArgs(['--no-reload']).noReload, true, '--no-reload should set noReload to true');
    assert.strictEqual(parseArgs(['--no-reload=true']).noReload, true, '--no-reload=true should set noReload to true');
    assert.strictEqual(parseArgs(['--no-reload=false']).noReload, false, '--no-reload=false should set noReload to false');
    assert.strictEqual(parseArgs([]).noReload, false, 'default should set noReload to false');

    // Verify end-to-end hot reload suppression in CLI process
    const tmpDir = path.join(__dirname, 'temp_cli_noreload');
    if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'sample.json'), JSON.stringify({ version: 'v1' }));

    const getAvailablePort = () => new Promise((resolve, reject) => {
      const s = http.createServer();
      s.listen(0, () => {
        const p = s.address().port;
        s.close(() => resolve(p));
      });
      s.on('error', reject);
    });
    const cliTestPort = await getAvailablePort();

    const cliPath = path.join(__dirname, '..', 'bin', 'cli.js');
    const child = cp.spawn(process.execPath, [cliPath, '--port', String(cliTestPort), '--dir', tmpDir, '--no-reload'], {
      stdio: ['ignore', 'pipe', 'pipe']
    });

    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('CLI spawn timeout')), 5000);
        child.stdout.on('data', d => {
          if (d.toString().includes('🚀 moq')) {
            clearTimeout(timeout);
            resolve();
          }
        });
        child.on('error', (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      const get = () => new Promise((resolve, reject) => {
        http.get(`http://localhost:${cliTestPort}/sample`, res => {
          let data = '';
          res.on('data', c => data += c);
          res.on('end', () => {
            try {
              resolve(JSON.parse(data));
            } catch (e) {
              reject(e);
            }
          });
        }).on('error', reject);
      });

      const r1 = await get();
      assert.strictEqual(r1.version, 'v1');

      // Update mock file on disk
      fs.writeFileSync(path.join(tmpDir, 'sample.json'), JSON.stringify({ version: 'v2' }));
      await new Promise(r => setTimeout(r, 200));

      const r2 = await get();
      assert.strictEqual(r2.version, 'v1', 'Cached version should persist when hot reloading is disabled');

      console.log('✅ CLI entrypoint --no-reload disables hot reload');
      passed++;
    } finally {
      child.kill();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } catch (e) {
    console.log('❌ CLI entrypoint --no-reload error', e);
    failed++;
  }

  // Test 13: Method-prefixed routing edge cases (no GET bleed, basename method prefix, dynamic method prefix)
  try {
    const fs = require('fs');
    assert.deepStrictEqual(moqInstance._parseMockFile('POST-api/users/:id.json'), {
      method: 'POST',
      fileRoute: '/api/users/:id',
      explicitMethod: true
    });
    assert.deepStrictEqual(moqInstance._parseMockFile('api/PATCH-users.json'), {
      method: 'PATCH',
      fileRoute: '/api/users',
      explicitMethod: true
    });

    const rLeak = await request('GET', '/POST-api/users', port);
    assert.strictEqual(rLeak.status, 404, 'GET /POST-api/users must not serve POST-api/users.json');

    const patchFile = path.join(mocksDir, 'api', 'PATCH-users.json');
    fs.writeFileSync(patchFile, JSON.stringify({ patchSuccess: true }));
    try {
      server.reloadMocks();
      const rPatch = await request('PATCH', '/api/users', port);
      assert.strictEqual(rPatch.status, 200);
      assert.strictEqual(rPatch.body.patchSuccess, true);
    } finally {
      if (fs.existsSync(patchFile)) fs.unlinkSync(patchFile);
      server.reloadMocks();
    }

    console.log('✅ Method-prefixed routing edge cases');
    passed++;
  } catch (e) {
    console.log('❌ Method-prefixed routing edge cases error', e);
    failed++;
  }

  // Test 14: Ephemeral port 0 & unsupported proxy protocol rejection
  try {
    const zeroPortServer = new MoqServer({ port: 0, mocksDir, noReload: true });
    assert.strictEqual(zeroPortServer.port, 0, 'port: 0 should not fall back to 3000');

    const badProxyServer = new MoqServer({
      port: 0,
      mocksDir: path.join(__dirname, 'empty-mocks'),
      proxy: true,
      proxyTarget: 'ftp://example.com',
      noReload: true
    });
    assert.strictEqual(badProxyServer.parsedProxyTarget, false, 'non-HTTP/HTTPS proxy protocol should be rejected');
    const badProxyHttp = await new Promise(r => {
      const s = badProxyServer.app.listen(0, () => r(s));
    });
    try {
      const badPort = badProxyHttp.address().port;
      const r = await request('GET', '/anything', badPort);
      assert.strictEqual(r.status, 500);
    } finally {
      badProxyHttp.close();
    }

    console.log('✅ Ephemeral port 0 and proxy protocol validation');
    passed++;
  } catch (e) {
    console.log('❌ Ephemeral port 0 / proxy protocol validation error', e);
    failed++;
  }

  // Test 15: package.json start script points to CLI entrypoint
  try {
    const pkg = JSON.parse(readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
    assert.strictEqual(pkg.scripts.start, 'node bin/cli.js');
    assert.strictEqual(pkg.scripts.dev, 'nodemon bin/cli.js');
    console.log('✅ package.json start/dev scripts reference bin/cli.js');
    passed++;
  } catch (e) {
    console.log('❌ package.json start/dev scripts check failed', e);
    failed++;
  }

  // Test 16: CORS headers & OPTIONS preflight
  try {
    const rGet = await request('GET', '/api/users', port);
    assert.strictEqual(rGet.status, 200);
    assert.strictEqual(rGet.headers['access-control-allow-origin'], '*');
    assert.ok(rGet.headers['access-control-allow-methods'].includes('POST'));

    const rPreflight = await request('OPTIONS', '/api/users', port, null, {
      'Access-Control-Request-Headers': 'X-Custom-Header, Content-Type'
    });
    assert.strictEqual(rPreflight.status, 204);
    assert.strictEqual(rPreflight.headers['access-control-allow-origin'], '*');
    assert.strictEqual(rPreflight.headers['access-control-allow-headers'], 'X-Custom-Header, Content-Type');

    const rBadHeader = await request('OPTIONS', '/api/users', port, null, {
      'Access-Control-Request-Headers': 'Bad;Header<Value>'
    });
    assert.strictEqual(rBadHeader.status, 204);
    assert.strictEqual(rBadHeader.headers['access-control-allow-headers'], 'Content-Type, Authorization, X-Requested-With');

    console.log('✅ CORS headers and OPTIONS preflight');
    passed++;
  } catch (e) {
    console.log('❌ CORS headers and OPTIONS preflight error', e);
    failed++;
  }

  // Test 17: Non-HTTP uppercase prefixes are not misparsed as HTTP methods
  try {
    const fs = require('fs');
    assert.deepStrictEqual(moqInstance._parseMockFile('api/US-states.json'), {
      method: 'GET',
      fileRoute: '/api/US-states',
      explicitMethod: false
    });
    assert.deepStrictEqual(moqInstance._parseMockFile('API-v1/users.json'), {
      method: 'GET',
      fileRoute: '/API-v1/users',
      explicitMethod: false
    });
    assert.deepStrictEqual(moqInstance._parseMockFile('api/POST-.json'), {
      method: 'POST',
      fileRoute: '/api',
      explicitMethod: true
    });

    const usStatesFile = path.join(mocksDir, 'api', 'US-states.json');
    fs.writeFileSync(usStatesFile, JSON.stringify({ states: ['CA', 'NY'] }));
    try {
      server.reloadMocks();
      const rStates = await request('GET', '/api/US-states', port);
      assert.strictEqual(rStates.status, 200);
      assert.deepStrictEqual(rStates.body.states, ['CA', 'NY']);
    } finally {
      if (fs.existsSync(usStatesFile)) fs.unlinkSync(usStatesFile);
      server.reloadMocks();
    }

    console.log('✅ Non-HTTP uppercase prefixes preserved as GET routes');
    passed++;
  } catch (e) {
    console.log('❌ Non-HTTP uppercase prefixes error', e);
    failed++;
  }

  // Test 18: Proxy timeout returns 504 (no 502 race) & start() updates ephemeral port 0
  try {
    const pendingRes = [];
    const slowUpstream = http.createServer((req, res) => {
      pendingRes.push(res);
    });
    await new Promise(r => slowUpstream.listen(0, r));
    const slowPort = slowUpstream.address().port;

    const timeoutProxy = new MoqServer({
      port: 0,
      mocksDir: path.join(__dirname, 'empty-mocks'),
      proxy: true,
      proxyTarget: `http://localhost:${slowPort}`,
      proxyTimeout: 100,
      noReload: true
    });
    const timeoutHttp = timeoutProxy.start();
    await new Promise(r => timeoutHttp.on('listening', r));

    try {
      assert.ok(timeoutProxy.port > 0, 'start() should update port when bound to ephemeral port 0');
      const rTimeout = await request('GET', '/slow-endpoint', timeoutProxy.port);
      assert.strictEqual(rTimeout.status, 504, `Expected 504 Gateway timeout, got ${rTimeout.status}`);
      assert.strictEqual(rTimeout.body.error, 'Gateway timeout');
    } finally {
      for (const r of pendingRes) r.destroy();
      timeoutHttp.close();
      slowUpstream.close();
    }

    console.log('✅ Proxy timeout returns 504 and start() resolves ephemeral port');
    passed++;
  } catch (e) {
    console.log('❌ Proxy timeout / ephemeral port test error', e);
    failed++;
  }

  // Test 19: CLI --port validation
  try {
    const { parseArgs } = require('../bin/cli.js');
    assert.throws(() => parseArgs(['--port', 'abc']), RangeError);
    assert.throws(() => parseArgs(['--port', '-1']), RangeError);
    assert.throws(() => parseArgs(['--port', '70000']), RangeError);
    assert.strictEqual(parseArgs(['--port', '0']).port, 0);
    console.log('✅ CLI --port range validation');
    passed++;
  } catch (e) {
    console.log('❌ CLI --port validation error', e);
    failed++;
  }

  // Cleanup
  server.close();
  httpServer.close();

  console.log(`\n📊 Tests: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
  console.error('Test suite error:', err);
  process.exit(1);
});
