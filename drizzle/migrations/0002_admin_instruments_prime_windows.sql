ALTER TABLE public.desk_instruments ADD COLUMN IF NOT EXISTS prime_windows jsonb;

UPDATE public.desk_instruments SET prime_windows = '[[540,780],[1170,1415]]'::jsonb WHERE id = 'CRUDEOIL';
UPDATE public.desk_instruments SET prime_windows = '[[555,690],[795,935]]'::jsonb WHERE id = 'NIFTY';