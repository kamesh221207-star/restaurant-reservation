-- Run only after verifying that public.restaurant_tables is empty.
-- Adds a small demonstration inventory without changing existing table records.
INSERT INTO public.restaurant_tables (table_number, capacity, table_status)
SELECT sample.table_number, sample.capacity, 'Available'
FROM (VALUES
    (1, 2),
    (2, 2),
    (3, 4),
    (4, 4),
    (5, 6),
    (6, 8)
) AS sample(table_number, capacity)
WHERE NOT EXISTS (
    SELECT 1
    FROM public.restaurant_tables
)
ON CONFLICT (table_number) DO NOTHING;
