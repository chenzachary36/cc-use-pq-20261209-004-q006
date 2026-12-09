import { build } from './assets.js';

console.log(JSON.stringify(await build(process.env.REVIEW_ASSETS ?? 'public-build'), null, 2));
