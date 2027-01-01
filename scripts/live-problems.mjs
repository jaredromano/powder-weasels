const FORECAST_HOURS = 8;
const STATION_HOURS = 36;

/** What is wrong with the live list. A few mountains can fail on their own, so only a pattern counts. */
export function liveProblems(mountains, now) {
  const olderThan = (iso, hours) => !iso || now - Date.parse(iso) > hours * 3_600_000;
  const next5 = (m) => m.outlook?.totals.days1to5.byModel ?? {};
  const withStation = mountains.filter((m) => m.mountain.snotel);
  const all = mountains.length;
  const checks = [
    [`forecasts are more than ${FORECAST_HOURS} hours old`, mountains.filter((m) => olderThan(m.forecastAt, FORECAST_HOURS)).length, all, 1 / 5],
    [`snow stations have no reading in ${STATION_HOURS} hours`, withStation.filter((m) => olderThan(m.conditions?.observedAt, STATION_HOURS)).length, withStation.length, 1 / 2],
    ...['gfs', 'ecmwf', 'gem'].map((model) => [`mountains have no ${model.toUpperCase()} forecast`, mountains.filter((m) => next5(m)[model] == null).length, all, 1 / 5]),
    // Canada and the offices that stop after 3 days never have one: about a third.
    ['mountains have no Weather Service forecast', mountains.filter((m) => next5(m).nws == null).length, all, 2 / 3],
    ['mountains have no past snow', mountains.filter((m) => m.recent.groups.days1to5.totalIn === null).length, all, 1 / 5],
  ];
  return checks.map(([what, count, of, limit]) => ({ text: `${count} of ${of} ${what}.`, bad: of === 0 || count > of * limit }));
}
