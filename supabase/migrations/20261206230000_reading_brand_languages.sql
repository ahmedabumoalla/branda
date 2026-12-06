-- User's word of 2026-12-06 («ابدأ وعدل القاعدة وانشر»): an owner's account opens in their country's language, with
-- English and Arabic as second languages. A brand's first language and a wallet pass language accept any two-letter
-- code, so a new language needs only its dictionary in the application. Toestelpunt, the first Dutch brand, opens in
-- Dutch, and its default card wording (still the Arabic defaults) is written in Dutch.
ALTER TABLE public.cafes DROP CONSTRAINT cafes_default_language_check;
ALTER TABLE public.cafes ADD CONSTRAINT cafes_default_language_check CHECK (default_language ~ '^[a-z]{2}$');
ALTER TABLE public.wallet_passes DROP CONSTRAINT wallet_passes_display_language_check;
ALTER TABLE public.wallet_passes ADD CONSTRAINT wallet_passes_display_language_check CHECK (display_language ~ '^[a-z]{2}$');

UPDATE public.cafes SET default_language = 'nl'
WHERE id = '03b7ac2f-7f15-42f3-a777-e066141028f6' AND phone_country = 'NL' AND deleted_at IS NULL;

UPDATE public.cafe_loyalty_programs SET
  card_title = 'Klantenkaart',
  card_subtitle = 'Spaar stempels en krijg je beloning',
  reward_name = 'Gratis product',
  stamp_label = 'Stempel',
  terms = 'De algemene voorwaarden van de winkel zijn van toepassing',
  updated_at = now()
WHERE cafe_id = '03b7ac2f-7f15-42f3-a777-e066141028f6'
  AND card_title = 'بطاقة الولاء' AND reward_name = 'منتج مجاني';

UPDATE public.cafe_loyalty_experience SET
  nearby_message = 'In de buurt? Kom langs voor je nieuwe telefoon of accessoires, we zien je graag',
  updated_at = now()
WHERE cafe_id = '03b7ac2f-7f15-42f3-a777-e066141028f6'
  AND nearby_message = 'قريب منّا؟ خذ لك لحظة قهوة يسعدنا نشوفك';
