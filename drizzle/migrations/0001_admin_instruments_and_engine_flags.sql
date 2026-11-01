ALTER TABLE public.desk_config ADD COLUMN IF NOT EXISTS engine_flags jsonb NOT NULL DEFAULT '{"sessionWindows":true,"dynamicAtr":true,"expiryGamma":true,"strikeMigration":true}'::jsonb;

ALTER TABLE public.desk_state ADD COLUMN IF NOT EXISTS spot_ltp numeric;
ALTER TABLE public.desk_state ADD COLUMN IF NOT EXISTS basis numeric;

CREATE TABLE IF NOT EXISTS public.desk_instruments (
  id text PRIMARY KEY,
  label text NOT NULL,
  exchange text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  fut_id text NOT NULL DEFAULT '',
  fut_symbol text NOT NULL DEFAULT '',
  fut_segment text NOT NULL DEFAULT 'MCX_COMM',
  fut_instrument text NOT NULL DEFAULT 'FUTCOM',
  scrip_exch text NOT NULL DEFAULT 'MCX',
  symbol_prefix text NOT NULL DEFAULT '',
  chain_underlying_scrip text NOT NULL DEFAULT 'FUT',
  chain_underlying_seg text NOT NULL DEFAULT 'MCX_COMM',
  spot_seg text,
  spot_id integer,
  wall_zone numeric NOT NULL DEFAULT 20,
  sl_buffer numeric NOT NULL DEFAULT 2,
  min_risk numeric NOT NULL DEFAULT 4,
  max_risk numeric NOT NULL DEFAULT 60,
  max_pain_band numeric NOT NULL DEFAULT 10,
  wall_oi_band numeric NOT NULL DEFAULT 50,
  overlap_band numeric NOT NULL DEFAULT 50,
  retest_band numeric NOT NULL DEFAULT 5,
  lot integer NOT NULL DEFAULT 100,
  wall_map_range integer NOT NULL DEFAULT 350,
  session_open_min integer NOT NULL DEFAULT 540,
  atr_period integer NOT NULL DEFAULT 14,
  max_candle_atr_mult numeric NOT NULL DEFAULT 2,
  overextend_pts numeric NOT NULL DEFAULT 20,
  min_aaa_rr numeric NOT NULL DEFAULT 1.8,
  htf_clearance_r numeric NOT NULL DEFAULT 1.5,
  trap_band numeric NOT NULL DEFAULT 10,
  min_aaa_rvol numeric NOT NULL DEFAULT 1.5,
  session_start integer NOT NULL DEFAULT 540,
  session_end integer NOT NULL DEFAULT 1415,
  sim_base numeric NOT NULL DEFAULT 5920,
  sim_scale numeric NOT NULL DEFAULT 1,
  hours text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.desk_instruments TO service_role;
ALTER TABLE public.desk_instruments ENABLE ROW LEVEL SECURITY;

INSERT INTO public.desk_instruments
  (id, label, exchange, sort_order, fut_segment, fut_instrument, scrip_exch, symbol_prefix, chain_underlying_scrip, chain_underlying_seg, spot_seg, spot_id, wall_zone, sl_buffer, min_risk, max_risk, max_pain_band, wall_oi_band, overlap_band, retest_band, lot, wall_map_range, session_open_min, atr_period, max_candle_atr_mult, overextend_pts, min_aaa_rr, htf_clearance_r, trap_band, min_aaa_rvol, session_start, session_end, sim_base, sim_scale, hours)
VALUES
  ('CRUDEOIL','CRUDEOIL','MCX',10,'MCX_COMM','FUTCOM','MCX','CRUDEOIL-','FUT','MCX_COMM',NULL,NULL,20,2,4,60,10,50,50,5,100,350,540,14,2,20,1.8,1.5,10,1.5,540,1415,5920,1,'9:00 AM – 11:30 PM IST'),
  ('NIFTY','NIFTY','NSE',20,'NSE_FNO','FUTIDX','NSE','NIFTY-','13','IDX_I','IDX_I',13,40,5,15,120,25,100,100,12,75,600,555,14,2,30,1.8,1.5,15,1.5,555,935,24500,3,'9:15 AM – 3:30 PM IST')
ON CONFLICT (id) DO NOTHING;

-- Carry any already-configured futures IDs from desk_config into the seeded rows.
UPDATE public.desk_instruments i
SET fut_id = COALESCE(NULLIF(c.crude_fut_id, ''), i.fut_id),
    fut_symbol = COALESCE(NULLIF(c.crude_fut_symbol, ''), i.fut_symbol)
FROM public.desk_config c
WHERE i.id = 'CRUDEOIL' AND c.id = 1;

UPDATE public.desk_instruments i
SET fut_id = COALESCE(NULLIF(c.nifty_fut_id, ''), i.fut_id),
    fut_symbol = COALESCE(NULLIF(c.nifty_fut_symbol, ''), i.fut_symbol)
FROM public.desk_config c
WHERE i.id = 'NIFTY' AND c.id = 1;