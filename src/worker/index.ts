import { Hono } from 'hono';
import type { AppEnv, Env } from './env.ts';
import { runAlerts } from './jobs/alerts.ts';
import { runDigest } from './jobs/digest.ts';
import { runList } from './jobs/list.ts';
import { runForecastRefresh, runStationOrNwsRefresh } from './jobs/refresh.ts';
import { fail } from './lib/http.ts';
import { adminRoutes } from './routes/admin.ts';
import { forecastRoutes } from './routes/forecast.ts';
import { memberRoutes } from './routes/members.ts';
import { skiDayRoutes } from './routes/ski-days.ts';

const app = new Hono<AppEnv>().basePath('/api');
app.route('/', forecastRoutes);
app.route('/', memberRoutes);
app.route('/', skiDayRoutes);
app.route('/', adminRoutes);
app.notFound((c) => fail(c, 404, 'not_found', 'Not found.'));
app.onError((err, c) => {
  console.error('request failed', err);
  return fail(c, 500, 'internal', 'Something went wrong.');
});

const JOBS: Record<string, (env: Env, now: number) => Promise<void>> = {
  '*/2 * * * *': runForecastRefresh,
  '1-59/2 * * * *': runStationOrNwsRefresh,
  '* * * * *': runList,
  '5,15,25,35,45,55 * * * *': runAlerts,
  '15,45 * * * *': runDigest,
};

export default {
  fetch: app.fetch,
  async scheduled(controller, env) {
    await JOBS[controller.cron]?.(env, Math.floor(controller.scheduledTime / 1000));
  },
} satisfies ExportedHandler<Env>;
