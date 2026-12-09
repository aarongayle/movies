-- Movie Tinder schema for Cloudflare D1 and local SQLite (Google Federated Auth)

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  name TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#b91c1c',
  token TEXT NOT NULL UNIQUE,
  is_admin INTEGER NOT NULL DEFAULT 0,
  services_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);

CREATE TABLE IF NOT EXISTS partner_links (
  user_a_id TEXT NOT NULL,
  user_b_id TEXT NOT NULL,
  label TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_a_id, user_b_id),
  FOREIGN KEY (user_a_id) REFERENCES profiles(id) ON DELETE CASCADE,
  FOREIGN KEY (user_b_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS swipes (
  profile_id TEXT NOT NULL,
  movie_id TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('like', 'dislike', 'loved', 'watched', 'skip')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (profile_id, movie_id),
  FOREIGN KEY (profile_id) REFERENCES profiles(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_swipes_profile_decision ON swipes(profile_id, decision);
CREATE INDEX IF NOT EXISTS idx_swipes_movie_decision ON swipes(movie_id, decision);

CREATE TABLE IF NOT EXISTS movie_snapshots (
  movie_id TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  trailer_url TEXT,
  trailer_fetched_at TEXT,
  updated_at TEXT NOT NULL
);
