'use server';

import { getSessionUser } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ALDEEM_SLUG } from '@/lib/platform/aldeem';

/** The Aldeem account's registered name (cafes.name), the brand line of every report it exports. The name is public
 *  (the store shows it); a signed-in viewer is still required */
export async function readAldeemReportBrandAction(): Promise<string | null> {
  if (!await getSessionUser()) return null;
  const { data } = await createAdminClient().from('cafes').select('name').eq('slug', ALDEEM_SLUG).maybeSingle();
  return typeof data?.name === 'string' && data.name.trim() ? data.name.trim() : null;
}
