-- data_json is an NwsSnow (src/worker/lib/nws.ts).
CREATE TABLE nws_snow (
  mountain_id TEXT PRIMARY KEY,
  fetched_at INTEGER,
  last_attempt_at INTEGER NOT NULL,
  data_json TEXT
);

-- Starts with what the forecasts already hold, so the Weather Service doesn't drop out until every mountain has had its turn.
INSERT INTO nws_snow
SELECT mountain_id, fetched_at, fetched_at,
  json_object(
    'bands', json(CASE WHEN json_type(data_json, '$.snowIn.base.nws') IS NULL THEN '["mid","summit"]' ELSE '["base","mid","summit"]' END),
    'periods', (
      SELECT json_group_array(json_object('start', (data_json ->> '$.startHour') + key * 3600, 'hours', 1, 'snowIn', value))
      FROM json_each(data_json, '$.snowIn.summit.nws') WHERE value IS NOT NULL
    )
  )
FROM forecasts WHERE json_type(data_json, '$.snowIn.summit.nws') IS NOT NULL AND fetched_at IS NOT NULL;
