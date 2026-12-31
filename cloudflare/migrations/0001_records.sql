-- Everything the app stores about a person's health. The payload is encrypted when the Worker has
-- a key. The other columns are readable, because the database sorts and deletes by them.
CREATE TABLE records (
  user_id TEXT NOT NULL,
  -- 'health', 'live_gait' or 'live_balance'
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  -- The kind of reading, such as 'heart_rate'
  type TEXT NOT NULL,
  -- Both in milliseconds since 1970
  recorded_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (user_id, collection, id)
) WITHOUT ROWID;

CREATE INDEX records_newest ON records (user_id, collection, recorded_at DESC, id DESC);
CREATE INDEX records_newest_of_type ON records (user_id, collection, type, recorded_at DESC, id DESC);
CREATE INDEX records_expired ON records (expires_at);
