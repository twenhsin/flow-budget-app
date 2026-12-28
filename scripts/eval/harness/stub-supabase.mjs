// 取代 #supabase/server：event 上掛 mock client / user
export const serverSupabaseClient = async event => event.client
export const serverSupabaseUser = async event => event.user ?? null
