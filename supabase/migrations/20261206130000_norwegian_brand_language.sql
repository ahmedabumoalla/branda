-- User's word of 2026-12-06: Norway's brands work in Norwegian first and English second.
-- Norwegian (nb) joins Arabic and English as a brand's first language and as a wallet pass language,
-- and brjoos, the first Norwegian brand, opens in Norwegian.
ALTER TABLE public.cafes DROP CONSTRAINT cafes_default_language_check;
ALTER TABLE public.cafes ADD CONSTRAINT cafes_default_language_check CHECK (default_language IN ('ar', 'en', 'nb'));
ALTER TABLE public.wallet_passes DROP CONSTRAINT wallet_passes_display_language_check;
ALTER TABLE public.wallet_passes ADD CONSTRAINT wallet_passes_display_language_check CHECK (display_language IN ('ar', 'en', 'nb'));
UPDATE public.cafes SET default_language = 'nb'
WHERE id = (SELECT cafe_id FROM public.whatsapp_agent_drafts WHERE id = '8d83f4cc-dd74-4685-8cc2-883c456cb8d9' AND status = 'created')
  AND phone_country = 'NO' AND deleted_at IS NULL;
