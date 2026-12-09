import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DeskError, absent, integer, invalid, programOf, reviewerOf } from '../intake/contracts.js';
import { deliveryModes } from '../tooling/assets.js';
import { document } from './document.js';

function parameter(url, key, fallback) {
  const values = url.searchParams.getAll(key);
  if (values.length > 1) throw invalid('parameter', '不能重复指定 ' + key);
  return values[0] ?? fallback;
}

function numeric(url, key, fallback, min, max) {
  const raw = parameter(url, key);
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw)) throw invalid('number', '无效筛选值');
  return integer(Number(raw), key, min, max);
}

function send(response, status, data, type, headers = {}) {
  response.writeHead(status, {
    'Content-Type': type, 'Content-Length': Buffer.byteLength(data),
    'X-Content-Type-Options': 'nosniff', ...headers,
  });
  response.end(data);
}

function json(response, status, data, headers = {}) {
  return send(response, status, JSON.stringify(data), 'application/json; charset=utf-8', {
    'Cache-Control': 'no-store', ...headers,
  });
}

function check(request, response, method) {
  if (request.method !== method) {
    response.setHeader('Allow', method);
    throw new DeskError(405, 'method', '此入口不接受该方法');
  }
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new DeskError(415, 'type', '提交需要 JSON 对象');
  }
  const buffers = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 160000) buffers.push(chunk);
  }
  if (size > 160000) throw new DeskError(413, 'size', '请求内容过长');
  try {
    const content = JSON.parse(Buffer.concat(buffers).toString('utf8'));
    if (!content || typeof content !== 'object' || Array.isArray(content)) throw Error('object');
    return content;
  } catch {
    throw invalid('json', '无法读取请求对象');
  }
}

function filter(url) {
  const phase = parameter(url, 'phase', '');
  if (phase && !['open', 'closed'].includes(phase)) throw invalid('phase', '请选择有效的案卷状态');
  const program = parameter(url, 'program');
  const owner = parameter(url, 'owner');
  if (program) programOf(program);
  if (owner) reviewerOf(owner);
  return { phase, program, owner };
}

async function handleCase(board, request, response, url, id, action) {
  if (!action) {
    check(request, response, 'GET');
    return json(response, 200, board.read(id));
  }
  if (action === 'export') {
    check(request, response, 'GET');
    const rev = numeric(url, 'rev', undefined, 1, Number.MAX_SAFE_INTEGER);
    const report = board.export(id, rev);
    return json(response, 200, report, {
      'Content-Disposition': 'attachment; filename="' + id + '-v' + report.decision.caseRev + '.json"',
    });
  }
  if (!['annotate', 'claim', 'decide', 'reopen'].includes(action)) throw absent('route', '未知入口');
  check(request, response, 'POST');
  const input = await body(request);
  return json(response, 200, board.submit(input.actor, action, id, input));
}

async function handleHandover(board, request, response, id, handoverId, action) {
  if (!handoverId) {
    check(request, response, 'POST');
    const input = await body(request);
    const result = board.deliverHandover(input.actor, id, input);
    return json(response, 200, result);
  }
  if (action !== 'resolve') throw absent('route', '未知入口');
  check(request, response, 'POST');
  const input = await body(request);
  return json(response, 200, board.resolveHandover(input.actor, handoverId, input));
}

async function handleProgram(board, request, response, url, program, id, action) {
  if (request.method === 'POST' && !id) {
    const received = board.ingest(program, await body(request));
    return json(response, 200, received);
  }
  check(request, response, 'GET');
  if (action === 'compare') {
    const left = numeric(url, 'left', 0, 1, Number.MAX_SAFE_INTEGER);
    const right = numeric(url, 'right', 0, 1, Number.MAX_SAFE_INTEGER);
    if (!left || !right) throw invalid('number', '请选择两个转录版本');
    return json(response, 200, board.compare(program, id, left, right));
  }
  if (action === 'context') {
    const rev = numeric(url, 'rev', 0, 1, Number.MAX_SAFE_INTEGER);
    if (!rev) throw invalid('number', '请选择锚点版本');
    return json(response, 200, board.context(program, id, rev));
  }
  if (id) return json(response, 200, board.versions(program, id));
  return json(response, 200, board.captions(program, {
    from: numeric(url, 'from', 0, 0, 86400000),
    limit: numeric(url, 'limit', 80, 1, 100),
    after: parameter(url, 'after', null),
  }));
}

export async function serverOf(board, assets, logger = console) {
  const style = await readFile(new URL('./review.css', import.meta.url));
  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname;
      if (path === '/') {
        check(request, response, 'GET');
        const delivery = parameter(url, 'delivery', 'split');
        if (!deliveryModes.includes(delivery)) throw invalid('delivery', '交付方式无效');
        const actor = reviewerOf(parameter(url, 'actor', 'ming')).id;
        const fields = filter(url);
        return send(response, 200, document({ delivery, actor, phase: fields.phase, ...board.queue(fields) }),
          'text/html; charset=utf-8', { 'Cache-Control': 'no-store' });
      }
      if (path === '/review.css') {
        check(request, response, 'GET');
        return send(response, 200, style, 'text/css; charset=utf-8', { 'Cache-Control': 'no-cache' });
      }
      const asset = assets.get(path);
      if (asset) {
        check(request, response, 'GET');
        const found = request.headers['if-none-match'] === asset.etag;
        return send(response, found ? 304 : 200, found ? '' : asset.body, 'text/javascript; charset=utf-8', {
          ETag: asset.etag, 'Cache-Control': asset.entry ? 'no-cache' : 'public, max-age=31536000, immutable',
        });
      }
      if (path === '/api/cases') {
        if (request.method === 'POST') {
          const input = await body(request);
          const result = board.submit(input.actor, 'open', null, input);
          return json(response, result.replayed ? 200 : 201, result);
        }
        check(request, response, 'GET');
        return json(response, 200, board.queue(filter(url)));
      }
      const handoverPath = path.match(/^\/api\/cases\/(R[1-9]\d*)\/handovers(?:\/(H[1-9]\d*)(?:\/(resolve))?)?$/);
      if (handoverPath) return await handleHandover(board, request, response, ...handoverPath.slice(1));
      const casePath = path.match(/^\/api\/cases\/(R[1-9]\d*)(?:\/([a-z]+))?$/);
      if (casePath) return await handleCase(board, request, response, url, ...casePath.slice(1));
      const captionPath = path.match(/^\/api\/programs\/([a-z-]+)\/captions(?:\/([a-z0-9-]+)(?:\/(compare|context))?)?$/);
      if (captionPath) return await handleProgram(board, request, response, url, ...captionPath.slice(1));
      throw absent('route', '未知入口');
    } catch (error) {
      if (response.destroyed) return;
      if (error instanceof DeskError) return json(response, error.status, {
        code: error.code, message: error.message, details: error.details,
      });
      logger.error(error);
      return json(response, 500, { code: 'internal', message: '工作台未能完成操作' });
    }
  });
}

export async function listen(server, port = 0) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return 'http://127.0.0.1:' + server.address().port;
}

export async function close(server) {
  if (server?.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
