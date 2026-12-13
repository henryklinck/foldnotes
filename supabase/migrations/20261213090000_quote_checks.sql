-- Result of the code check that each quote appears in the PDF text.
-- Written by the server together with the review; null for older reviews.
alter table public.reviews add column quote_checks jsonb;
