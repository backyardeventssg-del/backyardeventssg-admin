-- For a new, empty database. For existing databases, review additive migrations; do not drop tables.

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  kind TEXT DEFAULT 'Craft fair',
  theme TEXT DEFAULT '',        -- Sustainability / Handmade / Festive: Chinese New Year / Festive: Christmas
  start_date TEXT NOT NULL,     -- YYYY-MM-DD
  end_date TEXT NOT NULL,
  venue TEXT DEFAULT '',
  slots INTEGER DEFAULT 0,      -- total booths available; 0 means unlimited
  description TEXT DEFAULT '',
  booths TEXT DEFAULT '[]',     -- JSON: [{name, size, weekend, week}] prices in S$, 0 = not offered
  includes TEXT DEFAULT '',     -- what's provided, one item per line
  images TEXT DEFAULT '[]',     -- JSON: [{key, kind: "space" | "layout"}]
  apply INTEGER DEFAULT 0,      -- 1 = vendors apply first and you approve them (curated market)
  pack TEXT DEFAULT '',         -- vendor info pack text (load-in, parking...), shown only through a private link
  pack_token TEXT DEFAULT '',   -- the secret in that link
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL,
  booth_type TEXT DEFAULT '',
  duration TEXT DEFAULT '',      -- Weekend / Full week
  total INTEGER DEFAULT 0,       -- price x booths, worked out by the server
  name TEXT NOT NULL,
  business TEXT DEFAULT '',
  phone TEXT NOT NULL,
  email TEXT DEFAULT '',
  social TEXT DEFAULT '',        -- optional Instagram / Facebook link
  category TEXT DEFAULT '',      -- brand category chosen by the vendor (Food & beverage, Jewellery & accessories...)
  pay_id TEXT DEFAULT '',        -- HitPay payment request id
  pay_url TEXT DEFAULT '',       -- HitPay payment link sent to the vendor
  qty INTEGER DEFAULT 1,
  note TEXT DEFAULT '',
  status TEXT DEFAULT 'New',    -- New / Applied / Waitlist / Approved / Contacted / Paid / Declined / Cancelled
  show_public INTEGER DEFAULT 0, -- 1 = list this vendor on the event page line-up
  terms_at TEXT DEFAULT '',      -- when the vendor accepted the terms
  terms_ver TEXT DEFAULT '',     -- which version of the terms they accepted
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  business TEXT DEFAULT '',
  category TEXT DEFAULT 'Other', -- brand category, same list as the booking form
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  social TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Site content edited from the admin "Site content" tab (one row, key = 'site').
-- For an existing database, run just this one statement in the D1 console.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Shoppers who joined the WhatsApp list.
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,   -- digits only, with country code
  created_at TEXT DEFAULT (datetime('now'))
);

-- Additive and repeatable. Run against the isolated test database first.
-- Existing records are retained. A duplicate payment ID must be reviewed before applying the unique index.
CREATE INDEX IF NOT EXISTS bookings_event_status_qty ON bookings(event_id,status,qty);
CREATE UNIQUE INDEX IF NOT EXISTS bookings_payment_request ON bookings(pay_id) WHERE pay_id IS NOT NULL AND pay_id != '';
CREATE INDEX IF NOT EXISTS contacts_normalized_email ON contacts(lower(trim(email)));
CREATE INDEX IF NOT EXISTS events_start_date ON events(start_date);
