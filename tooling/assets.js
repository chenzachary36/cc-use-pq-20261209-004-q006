import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rollup } from 'rollup';

export const deliveryModes = ['split', 'full'];
const source = fileURLToPath(new URL('../interface/queue.js', import.meta.url));
const hash = value => createHash('sha256').update(value).digest('hex');

async function compile(dir, mode) {
  const bundle = await rollup({ input: source });
  try {
    const { output } = await bundle.write({
      dir,
      format: 'es',
      inlineDynamicImports: mode === 'full',
      entryFileNames: 'queue.js',
      chunkFileNames: '[name]-[hash].js',
    });
    return output.map(chunk => ({
      file: chunk.fileName,
      entry: chunk.isEntry,
      source: chunk.facadeModuleId?.split('/').at(-1) ?? null,
      sha: hash(chunk.code),
      size: Buffer.byteLength(chunk.code),
    }));
  } finally {
    await bundle.close();
  }
}

export async function build(root) {
  root = resolve(root);
  const staging = root + '.' + randomUUID();
  await mkdir(staging, { recursive: true });
  try {
    const releases = {};
    for (const mode of deliveryModes) releases[mode] = await compile(join(staging, mode), mode);
    const manifest = { schema: 1, releases };
    await writeFile(join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await rm(root, { recursive: true, force: true });
    await rename(staging, root);
    return manifest;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function assets(root) {
  const path = join(root, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    manifest = await build(root);
  }
  if (manifest.schema !== 1) throw Error('资源清单版本不受支持');
  const files = new Map();
  for (const mode of deliveryModes) {
    const entries = manifest.releases?.[mode];
    if (!Array.isArray(entries) || !entries.some(entry => entry.file === 'queue.js' && entry.entry)) {
      throw Error('资源清单缺少队列入口');
    }
    for (const entry of entries) {
      if (!/^[A-Za-z0-9_-]+\.js$/.test(entry.file)) throw Error('资源清单路径非法');
      const url = '/assets/' + mode + '/' + entry.file;
      const body = await readFile(join(root, mode, entry.file));
      if (files.has(url) || body.length !== entry.size || hash(body) !== entry.sha) throw Error('资源校验失败：' + url);
      files.set(url, { body, etag: '"' + entry.sha + '"', entry: entry.entry });
    }
  }
  return files;
}
