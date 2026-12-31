import { type DayForecast, type Band, MODELS, type SourceId } from '../../shared/types.ts';

export const MODEL_NAMES: Record<SourceId, string> = {
  gfs: 'GFS (US)',
  ecmwf: 'ECMWF (Europe)',
  gem: 'GEM (Canada)',
  nws: 'NWS (US)',
};

export const shortName = (source: SourceId) => MODEL_NAMES[source].split(' ')[0]!;

export const sourcesFor = (days: DayForecast[], band: Band): SourceId[] =>
  days.some((d) => d.snow[band].byModel.nws !== undefined) ? [...MODELS, 'nws'] : [...MODELS];
