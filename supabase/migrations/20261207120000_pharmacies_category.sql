-- User's word of 2026-12-07: a pharmacies category, run as an online store
alter table public.cafes drop constraint if exists cafes_business_category_check;
alter table public.cafes add constraint cafes_business_category_check check (
  business_category = any (array['cafes_coffee', 'restaurants', 'massage_centers', 'beauty_centers', 'hair_salons', 'clinics_health_centers',
    'gyms_fitness', 'retail_stores', 'clothing_stores', 'furniture', 'events_conferences', 'gifts_flowers', 'butcher_shops', 'kids_play_areas',
    'car_washes', 'other', 'pharmacies']::text[])
);
