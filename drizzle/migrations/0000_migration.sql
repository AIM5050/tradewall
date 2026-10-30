CREATE TABLE public.desk_config (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  client_id text NOT NULL DEFAULT '',
  token text NOT NULL DEFAULT '',
  token_saved_at timestamptz,
  crude_fut_id text NOT NULL DEFAULT '',
  crude_fut_symbol text NOT NULL DEFAULT '',
  nifty_fut_id text NOT NULL DEFAULT '',
  nifty_fut_symbol text NOT NULL DEFAULT '',
  telegram_chat_id text NOT NULL DEFAULT '',
  alerts_enabled boolean NOT NULL DEFAULT true,
  paused_reason text,
  lease_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.desk_config TO service_role;
ALTER TABLE public.desk_config ENABLE ROW LEVEL SECURITY;
INSERT INTO public.desk_config (id) VALUES (1);

CREATE TABLE public.desk_state (
  instrument text PRIMARY KEY,
  candles jsonb NOT NULL DEFAULT '[]',
  chain jsonb NOT NULL DEFAULT '[]',
  expiry text,
  ltp double precision,
  last_closed_t bigint,
  status text NOT NULL DEFAULT 'idle',
  error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.desk_state TO service_role;
ALTER TABLE public.desk_state ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.desk_trades (
  id text PRIMARY KEY,
  instrument text NOT NULL,
  status text NOT NULL,
  data jsonb NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX desk_trades_open_idx ON public.desk_trades (instrument, status);
GRANT ALL ON public.desk_trades TO service_role;
ALTER TABLE public.desk_trades ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.acquire_desk_lease(_seconds int)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE ok boolean;
BEGIN
  UPDATE public.desk_config SET lease_until = now() + make_interval(secs => _seconds)
  WHERE id = 1 AND (lease_until IS NULL OR lease_until < now())
  RETURNING true INTO ok;
  RETURN coalesce(ok, false);
END $$;
REVOKE ALL ON FUNCTION public.acquire_desk_lease(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_desk_lease(int) TO service_role;