// The Worker's entry point: its default export only. The local runtime (workerd, under
// `wrangler dev`) takes every named export of this module for an entry point and refuses a
// constant, so the router and everything else live in router.ts.
import { handle, type Env } from './router';

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
