// Supabase connection details (these two values are public by design – security
// is enforced by the database rules in supabase/setup.sql).
window.APP_CONFIG = {
  supabaseUrl: 'PASTE_SUPABASE_URL_HERE',
  supabaseAnonKey: 'PASTE_SUPABASE_ANON_KEY_HERE',
  // internal e-mail domain used behind the scenes for username logins (no mail is ever sent)
  authEmailDomain: 'users.moti-presentations.app',
};
