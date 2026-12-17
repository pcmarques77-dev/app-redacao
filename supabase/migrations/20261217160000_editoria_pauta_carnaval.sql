-- Editoria sazonal (UI some após 18/02/2027; o valor permanece no enum).
ALTER TYPE public.editoria_pauta ADD VALUE IF NOT EXISTS 'Carnaval';
