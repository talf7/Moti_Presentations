// Supabase connection details (these two values are public by design – security
// is enforced by the database rules in supabase/setup.sql).
window.APP_CONFIG = {
  supabaseUrl: 'https://aikbdkqzgyuyguklvhah.supabase.co',
  supabaseAnonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFpa2Jka3F6Z3l1eWd1a2x2aGFoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYxMDY3ODQsImV4cCI6MjExMTY4Mjc4NH0.RbeZf3pYoTrEBn8aSQoqn9QQYro6CJ4zvIzxNbI-5lE',
  // internal e-mail domain used behind the scenes for username logins (no mail is ever sent)
  authEmailDomain: 'users.moti-presentations.app',
};
