// backend: ./supabase.js
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const anon = process.env.SUPABASE_KEY; // public anon key

if (!url || !anon) {
  console.error("Missing SUPABASE_URL or SUPABASE_ANON_KEY in env");
}

const supabase = createClient(url, anon);
export default supabase;
