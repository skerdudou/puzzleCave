// The Worker's entry point: its default export only. The local runtime (workerd, under
// `wrangler dev`) takes every named export of this module for an entry point and refuses a
// constant, so the router and everything else live in router.ts.
import { handle, type Env } from './router';
import { D1StatsStore } from './statsStore';

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
  // the daily cron (wrangler.toml [triggers]): the players unseen for a long time and the old days
  // (budget, daily actives) are deleted
  scheduled: async (_event: unknown, env: Env) => {
    await new D1StatsStore(env.DB).purge(Date.now());
  },
};
