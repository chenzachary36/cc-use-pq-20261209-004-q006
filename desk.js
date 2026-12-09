import { resolve } from 'node:path';
import { Archive } from './review/archive.js';
import { Board } from './review/board.js';
import { seed } from './review/samples.js';
import { assets } from './tooling/assets.js';
import { listen, serverOf } from './interface/server.js';

const location = resolve(process.env.REVIEW_ARCHIVE ?? '.local/review.json');
const port = Number(process.env.PORT ?? '4173');
if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('端口无效');
const board = new Board(new Archive(location));
seed(board);
const server = await serverOf(board, await assets(resolve(process.env.REVIEW_ASSETS ?? 'public-build')));
console.log('直播内容复核台 ' + await listen(server, port));
