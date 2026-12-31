// The one function on Vercel. Everything it does is in lib/app.mjs.
import { createApp } from '../lib/app.mjs';

export default createApp({ env: process.env });
