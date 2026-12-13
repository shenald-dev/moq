#!/usr/bin/env node
/**
 * moq — HTTP mocks at the speed of thought
 * Zero-config mock server
 */

const express = require('express');
const path = require('path');
const chokidar = require('chokidar');
const fs = require('fs');
const http = require('http');
const https = require('https');

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const SAFE_HEADER_LIST_RE = /^[\w\s,.-]+$/;

class MoqServer {
  _trimTrailingSlashes(str) {
    if (str.length === 0) return str;
    let j = str.length - 1;
    while (j > 0 && str.charCodeAt(j) === 47) j--;
    return j === str.length - 1 ? str : str.slice(0, j + 1);
  }

  constructor(options = {}) {
    this.port = options.port !== undefined && options.port !== null ? options.port : 3000;
    this.mocksDir = options.mocksDir || './mocks';
    this.proxyMode = options.proxy || false;
    this.proxyTarget = options.proxyTarget;
    this.proxyTimeout = options.proxyTimeout !== undefined && options.proxyTimeout !== null ? options.proxyTimeout : 10000;
    this.noReload = options.noReload || false;

    if (this.proxyMode && this.proxyTarget) {
      try {
        const parsed = new URL(this.proxyTarget);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error(`Unsupported proxy protocol: ${parsed.protocol}`);
        }
        this.proxyIsHttps = parsed.protocol === 'https:';
        this.proxyHostname = parsed.hostname;
        this.proxyHost = parsed.host;
        this.proxyPort = parsed.port || (this.proxyIsHttps ? 443 : 80);
        const trimmed = this._trimTrailingSlashes(parsed.pathname);
        this.proxyBasePath = trimmed === '/' ? '' : trimmed;
        this.parsedProxyTarget = true;
      } catch (err) {
        console.error(`Invalid proxy target URL in options: ${this.proxyTarget}`);
        this.parsedProxyTarget = false;
      }
    } else {
      this.parsedProxyTarget = false;
    }

    // HTTP/HTTPS connection pooling for proxy mode
    this.httpAgent = new http.Agent({ keepAlive: true });
    this.httpsAgent = new https.Agent({ keepAlive: true });
    this.app = express();
    this.app.disable('x-powered-by');
    this.app.disable('etag');
    this.mockFilesCache = null;
    this.mockFilesSet = null;
    this.staticRoutes = null;
    this.dynamicRoutes = null;
    this.routeCache = new Map();
    this.mockDataCache = new Map();
    this.setupMiddleware();
    this.setupRoutes();

    if (!this.noReload) {
      this.setupHotReload();
    }
  }

  setupMiddleware() {
    // CORS middleware (advertised zero-config browser support)
    this.app.use((req, res, next) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
      const requestedHeaders = req.headers['access-control-request-headers'];
      const allowHeaders =
        typeof requestedHeaders === 'string' && SAFE_HEADER_LIST_RE.test(requestedHeaders)
          ? requestedHeaders
          : 'Content-Type, Authorization, X-Requested-With';
      res.setHeader('Access-Control-Allow-Headers', allowHeaders);
      next();
    });

    // Logging middleware
    this.app.use((req, res, next) => {
      console.log(`[${req.method}] ${req.path}`);
      next();
    });
  }

  setupRoutes() {
    // Health check
    this.app.get('/_health', (req, res) => {
      res.json({ status: 'ok', mode: this.proxyMode ? 'proxy' : 'mock' });
    });

    // Catch-all for mocks
    this.app.use((req, res, next) => {
      this.handleRequest(req, res, next).catch(next);
    });

    // 404 fallback
    this.app.use((req, res, next) => {
      this.notFoundHandler(req, res).catch(next);
    });

    // Global error handler
    this.app.use((err, req, res, next) => {
      console.error(`Express error: ${err.message}`);
      if (!res.headersSent) {
        res.status(err.status || 500).json({ error: err.message || 'Internal Server Error' });
      }
    });
  }

  async _readMockFile(filePath) {
    const cache = this.mockDataCache;
    let contentPromise = cache.get(filePath);
    if (!contentPromise) {
      contentPromise = fs.promises.readFile(filePath).then(content => {
        try {
          JSON.parse(content); // Validate JSON
          return content;
        } catch (e) {
          if (this.mockDataCache === cache) {
            if (cache.size > 10000) cache.clear();
            // Preserve the original error message for observability
            const rejectedPromise = Promise.reject(e);
            rejectedPromise.catch(() => {});
            cache.set(filePath, rejectedPromise);
          }
          e.isInvalidJsonCache = true;
          throw e;
        }
      });
      if (cache.size > 10000) cache.clear();
      cache.set(filePath, contentPromise);
    }

    try {
      return await contentPromise;
    } catch (e) {
      // If file reading failed (e.g. ENOENT after cache populate but before read resolves),
      // do not permanently cache the failure as "Invalid JSON".
      if (!e.isInvalidJsonCache && this.mockDataCache === cache) {
        cache.delete(filePath);
      }
      throw e;
    }
  }

  _decodeUriSafely(str, maxDepth = 5) {
    if (!str.includes('%')) return { value: str, hasError: false };
    let depth = 0;
    let currentDecoded = str;
    let hasError = false;
    while (currentDecoded.includes('%') && depth < maxDepth) {
      try {
        const nextDecoded = decodeURIComponent(currentDecoded);
        if (nextDecoded === currentDecoded) break;
        currentDecoded = nextDecoded;
      } catch (e) {
        if (depth === 0) hasError = true;
        break;
      }
      depth++;
    }
    return { value: currentDecoded, hasError };
  }

  _parseMockFile(file) {
    const fileWithoutExt = file.slice(0, -5);
    const topMethodEnd = fileWithoutExt.indexOf('-');
    if (topMethodEnd !== -1) {
      const topMethod = fileWithoutExt.slice(0, topMethodEnd);
      if (HTTP_METHODS.has(topMethod)) {
        return {
          method: topMethod,
          fileRoute: this._trimTrailingSlashes('/' + fileWithoutExt.slice(topMethodEnd + 1)),
          explicitMethod: true
        };
      }
    }

    const basename = path.posix.basename(fileWithoutExt);
    const dirname = path.posix.dirname(fileWithoutExt);
    const baseMethodEnd = basename.indexOf('-');
    if (baseMethodEnd !== -1) {
      const baseMethod = basename.slice(0, baseMethodEnd);
      if (HTTP_METHODS.has(baseMethod)) {
        const nameWithoutMethod = basename.slice(baseMethodEnd + 1);
        return {
          method: baseMethod,
          fileRoute: this._trimTrailingSlashes('/' + (dirname === '.' ? '' : dirname + '/') + nameWithoutMethod),
          explicitMethod: true
        };
      }
    }

    return {
      method: 'GET',
      fileRoute: this._trimTrailingSlashes('/' + fileWithoutExt),
      explicitMethod: false
    };
  }

  async handleRequest(req, res, next) {
    this.getMockFiles(); // Ensure mock files cache is ready for resolveMockPath
    // Try to find mock file
    const mockFile = this.resolveMockPath(req.method, req.path);

    // If proxy mode and target set, and no matching mock, proxy
    if (this.proxyMode && this.proxyTarget && !mockFile) {
      return this.proxyRequest(req, res);
    }

    if (mockFile) {
      try {
        const content = await this._readMockFile(mockFile);

        // Optionally read meta file for status/headers (future)
        res.status(200);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', content.length);
        res.end(content);
        console.log(`✅ Served mock: ${req.method} ${req.path} → ${path.basename(mockFile)}`);
      } catch (err) {
        console.error(`Mock error: ${err.message}`);
        res.status(500).json({ error: 'Mock file error' });
      }
      return;
    }

    // Respond to CORS preflight requests when no explicit OPTIONS mock or proxy handles them
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    // No mock found
    next();
  }

  resolveMockPath(method, route) {
    if (!this.mockFilesCache) {
      this.getMockFiles();
    }

    const cacheKey = `${method}:${route}`;
    const cachedRoute = this.routeCache.get(cacheKey);
    if (cachedRoute) {
      return cachedRoute;
    }

    // Normalize route to file pattern
    // Convert /api/users/123 → /api/users/:id.json if exists, or exact match
    route = this._trimTrailingSlashes(route); // remove trailing slash

    // Prevent OOM from malicious probing
    if (this.routeCache.size > 10000) {
      this.routeCache.clear();
    }

    const { value: decoded, hasError } = this._decodeUriSafely(route);
    if (hasError) return null;

    // Directory traversal prevention
    if (decoded.includes('..')) {
      return null;
    }

    const decodedRoute = this._trimTrailingSlashes(decoded);

    const matchedPath = this.staticRoutes.get(`${method}:${decodedRoute}`);
    if (matchedPath) {
      const p = path.join(this.mocksDir, matchedPath);
      this.routeCache.set(cacheKey, p);
      return p;
    }

    // Try dynamic: if /api/users/123 doesn't match, try /api/users/:id.json
    // Use the original route to split so that encoded slashes (%2F) don't alter the part count,
    // then decode the part before comparing to support decoded matches.
    let slashes = 0;
    for (let i = 0; i < route.length; i++) {
      if (route.charCodeAt(i) === 47) slashes++;
    }
    const partsLength = slashes + 1;

    const dynamicCandidates = this.dynamicRoutes.get(`${method}:${partsLength}`);
    if (dynamicCandidates) {
      const parts = route.split('/');
      let decodedParts = false;

      for (const candidate of dynamicCandidates) {
        if (!decodedParts) {
          for (let j = 0; j < parts.length; j++) {
            parts[j] = this._decodeUriSafely(parts[j]).value;
          }
          decodedParts = true;
        }

        let match = true;
        for (let i = 0; i < candidate.parts.length; i++) {
          if (candidate.parts[i].charCodeAt(0) === 58 && candidate.parts[i].length > 1) {
            if (parts[i].length === 0) {
              match = false;
              break;
            }
            continue;
          }

          if (candidate.parts[i] !== parts[i]) {
            match = false;
            break;
          }
        }
        if (match) {
          const p = path.join(this.mocksDir, candidate.file);
          this.routeCache.set(cacheKey, p);
          return p;
        }
      }
    }

    return null;
  }

  getMockFiles() {
    if (this.mockFilesCache) return this.mockFilesCache;
    if (!fs.existsSync(this.mocksDir)) {
      this.mockFilesCache = [];
      this.mockFilesSet = new Set();
      this.staticRoutes = new Map();
      this.dynamicRoutes = new Map();
      return this.mockFilesCache;
    }
    this.mockFilesCache = this.readDirRecursive(this.mocksDir, '');
    this.mockFilesSet = new Set(this.mockFilesCache);
    this.staticRoutes = new Map();
    this.dynamicRoutes = new Map();

    for (const file of this.mockFilesCache) {
      if (!file.endsWith('.json')) continue;

      const { method, fileRoute, explicitMethod } = this._parseMockFile(file);

      if (fileRoute.includes(':')) {
        const parts = fileRoute.split('/');
        const key = `${method}:${parts.length}`;
        let routes = this.dynamicRoutes.get(key);
        if (!routes) {
          routes = [];
          this.dynamicRoutes.set(key, routes);
        }
        routes.push({
          method,
          file,
          parts
        });
      } else {
        const key = `${method}:${fileRoute}`;
        if (explicitMethod || !this.staticRoutes.has(key)) {
          this.staticRoutes.set(key, file);
        }
      }
    }

    for (const routes of this.dynamicRoutes.values()) {
      routes.sort((a, b) => {
        for (let i = 0; i < a.parts.length; i++) {
          const aIsWildcard = a.parts[i].charCodeAt(0) === 58 && a.parts[i].length > 1;
          const bIsWildcard = b.parts[i].charCodeAt(0) === 58 && b.parts[i].length > 1;
          if (aIsWildcard && !bIsWildcard) return 1;
          if (!aIsWildcard && bIsWildcard) return -1;
        }
        return 0;
      });
    }

    return this.mockFilesCache;
  }

  readDirRecursive(dir, currentRelPath = '', results = []) {
    const list = fs.readdirSync(dir, { withFileTypes: true });
    for (const dirent of list) {
      const fullPath = path.join(dir, dirent.name);
      const itemRelPath = currentRelPath ? `${currentRelPath}/${dirent.name}` : dirent.name;
      if (dirent.isDirectory()) {
        this.readDirRecursive(fullPath, itemRelPath, results);
      } else {
        results.push(itemRelPath);
      }
    }
    return results;
  }

  async notFoundHandler(req, res) {
    // getMockFiles() is already called in handleRequest
    if (this.mockFilesSet && this.mockFilesSet.has('404.json')) {
      const fallback = path.join(this.mocksDir, '404.json');
      try {
        const content = await this._readMockFile(fallback);

        res.status(404);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Length', content.length);
        res.end(content);
      } catch {
        res.status(404).json({ error: 'Not found' });
      }
    } else {
      res.status(404).json({ error: 'Not found' });
    }
  }

  proxyRequest(req, res) {
    if (!this.parsedProxyTarget) {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Invalid proxy target URL configuration' });
      }
      return;
    }

    const reqPath = req.originalUrl || req.url;
    const targetPath = this.proxyBasePath + (reqPath.charCodeAt(0) === 47 ? reqPath : `/${reqPath}`);

    const transport = this.proxyIsHttps ? https : http;
    const options = {
      hostname: this.proxyHostname,
      port: this.proxyPort,
      path: targetPath,
      method: req.method,
      headers: { ...req.headers, host: this.proxyHost || this.proxyHostname },
      agent: this.proxyIsHttps ? this.httpsAgent : this.httpAgent
    };

    let proxyReq;
    try {
      proxyReq = transport.request(options, proxyRes => {
        res.status(proxyRes.statusCode);
        for (const key in proxyRes.headers) {
          try {
            res.setHeader(key, proxyRes.headers[key]);
          } catch (err) {
            console.error(`Warning: Failed to set header ${key}: ${err.message}`);
          }
        }
        proxyRes.on('error', err => {
          console.error('Proxy response error:', err.message);
          res.destroy(err);
        });
        res.on('error', err => {
          proxyRes.destroy(err);
        });
        res.on('close', () => {
          if (!res.writableEnded) {
            proxyRes.destroy();
            proxyReq.destroy();
          }
        });
        proxyRes.pipe(res);
      });
    } catch (err) {
      console.error('Proxy request initialization error:', err.message);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Bad gateway' });
      }
      return;
    }

    // Timeout to prevent hanging on slow/unresponsive upstreams
    let timedOut = false;
    proxyReq.setTimeout(this.proxyTimeout, () => {
      timedOut = true;
      if (!res.headersSent) {
        res.status(504).json({ error: 'Gateway timeout' });
      }
      proxyReq.destroy();
    });

    proxyReq.on('error', err => {
      if (timedOut) return;
      console.error('Proxy error:', err.message);
      if (!res.headersSent) {
        res.status(502).json({ error: 'Bad gateway' });
      }
    });

    res.on('close', () => {
      if (!res.writableEnded) {
        proxyReq.destroy();
      }
    });

    req.on('aborted', () => {
      proxyReq.destroy();
    });

    req.on('error', err => {
      proxyReq.destroy(err);
    });

    req.pipe(proxyReq);
  }

  setupHotReload() {
    if (!fs.existsSync(this.mocksDir)) return;
    this.watcher = chokidar.watch(this.mocksDir, { ignored: /(^|[\/\\])\../, persistent: true, ignoreInitial: true });
    this.watcher.on('add', path => {
      console.log(`📝 Mock added: ${path}`);
      this.scheduleReload();
    });
    this.watcher.on('change', path => {
      console.log(`📝 Mock changed: ${path}`);
      this.scheduleReload();
    });
    this.watcher.on('unlink', path => {
      console.log(`🗑️ Mock removed: ${path}`);
      this.scheduleReload();
    });
    this.watcher.on('error', err => {
      console.error('Watcher error:', err.message);
    });
  }

  scheduleReload() {
    if (this.reloadTimeout) {
      clearTimeout(this.reloadTimeout);
    }
    this.reloadTimeout = setTimeout(() => {
      this.reloadMocks();
    }, 100); // Debounce batch updates
  }

  reloadMocks() {
    this.mockFilesCache = null;
    this.mockDataCache = new Map();
    this.mockFilesSet = null;
    this.staticRoutes = null;
    this.dynamicRoutes = null;
    this.routeCache.clear();
    console.log('🔄 Mocks reloaded');
  }

  close() {
    if (this.reloadTimeout) {
      clearTimeout(this.reloadTimeout);
      this.reloadTimeout = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
    if (this.httpAgent) {
      this.httpAgent.destroy();
    }
    if (this.httpsAgent) {
      this.httpsAgent.destroy();
    }
  }

  start() {
    const server = this.app.listen(this.port, () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        this.port = addr.port;
      }
      console.log(`🚀 moq http://localhost:${this.port}`);
      console.log(`📁 Mocks dir: ${this.mocksDir}`);
      if (this.proxyMode) console.log(`🔗 Proxy → ${this.proxyTarget}`);
    });
    server.on('close', () => this.close());
    return server;
  }
}

module.exports = MoqServer;
