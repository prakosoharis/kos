-- 0001: skema awal Catatan Kos.
-- Konvensi:
--   * uang    = integer rupiah
--   * periode = date tanggal 1 (2027-03-01 = Maret 2027)
--   * tanggal sipil (masuk/keluar/transfer) = date, dihitung di Asia/Jakarta oleh aplikasi
--   * timestamptz untuk kejadian (dicatat, dibatalkan, ditinjau)
--   * tidak ada hard delete untuk data bisnis; pembatalan = kolom *_at + *_by

create type room_kind    as enum ('sewa', 'penjaga', 'fasilitas');
create type user_role    as enum ('admin', 'pemilik');
create type proof_status as enum ('baru', 'diterima', 'ditolak');

create table properties (
  id         smallint generated always as identity primary key,
  slug       text not null unique check (slug ~ '^[a-z0-9-]{1,32}$'),
  name       text not null,
  created_at timestamptz not null default now()
);

create table rooms (
  id          integer generated always as identity primary key,
  property_id smallint not null references properties (id),
  number      smallint not null check (number between 1 and 999),
  kind        room_kind not null,
  label       text,                                   -- 'Penjaga', 'Musala', 'Tempat cucian'
  base_price  integer not null default 0 check (base_price >= 0),
  updated_at  timestamptz not null default now(),
  unique (property_id, number),
  check (kind = 'sewa' or base_price = 0)
);

create table users (
  id            integer generated always as identity primary key,
  username      text not null unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  name          text not null check (length(btrim(name)) between 1 and 60),
  role          user_role not null,
  password_hash text not null,                        -- argon2id (format PHC)
  disabled_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table sessions (
  token_hash   bytea primary key,                     -- sha256(token); token mentah hanya di cookie
  user_id      integer not null references users (id),
  csrf_token   bytea not null,                        -- dibandingkan dengan header X-CSRF-Token
  user_agent   text,                                  -- label di halaman admin ("HP Android, Chrome")
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,                  -- created_at + 180 hari
  revoked_at   timestamptz,
  revoked_by   integer references users (id)
);
create index sessions_user_active on sessions (user_id) where revoked_at is null;

create table tenancies (
  id               integer generated always as identity primary key,
  room_id          integer not null references rooms (id),
  name             text not null check (length(btrim(name)) between 1 and 100),
  phone            text not null check (phone ~ '^62[0-9]{8,13}$'),  -- dinormalisasi 08xx -> 628xx
  move_in          date not null,
  planned_move_out date,
  moved_out        date,                              -- null = masih tinggal
  billing_start    date not null,                     -- "tagihan mulai bulan", tanggal 1
  monthly_price    integer not null check (monthly_price >= 0),
  created_by       integer not null references users (id),
  created_at       timestamptz not null default now(),
  updated_by       integer references users (id),
  updated_at       timestamptz,
  cancelled_at     timestamptz,                       -- "Batal" sesaat setelah salah isi penghuni baru
  cancelled_by     integer references users (id),
  check (extract(day from billing_start) = 1),
  check (billing_start >= date_trunc('month', move_in)::date),
  check (planned_move_out is null or planned_move_out >= move_in),
  check (moved_out is null or moved_out >= move_in),
  check ((cancelled_at is null) = (cancelled_by is null))
);
-- Aturan inti: satu kamar hanya punya satu penghuni aktif.
create unique index tenancies_one_active_per_room
  on tenancies (room_id) where moved_out is null and cancelled_at is null;

create table proofs (
  id                integer generated always as identity primary key,
  room_id           integer not null references rooms (id),
  submitted_name    text not null check (length(btrim(submitted_name)) between 1 and 100),
  period            date not null check (extract(day from period) = 1),
  amount            integer not null check (amount between 1 and 100000000),
  paid_on           date not null,                    -- tanggal transfer menurut penghuni
  file_key          text not null unique check (file_key ~ '^[a-f0-9]{32}$'),  -- nama acak di volume
  file_sha256       bytea not null,
  file_bytes        integer not null,
  status            proof_status not null default 'baru',
  reviewed_by       integer references users (id),
  reviewed_at       timestamptz,
  submitter_ip_hash bytea,                            -- HMAC(ip, secret) untuk rate limit; bukan IP mentah
  idempotency_key   uuid not null unique,
  created_at        timestamptz not null default now(),
  check ((status = 'baru') = (reviewed_at is null)),
  check ((reviewed_at is null) = (reviewed_by is null))
);
create index proofs_new         on proofs (created_at) where status = 'baru';
create index proofs_room_period on proofs (room_id, period);

create table payments (
  id              integer generated always as identity primary key,
  tenancy_id      integer not null references tenancies (id),
  period          date not null check (extract(day from period) = 1),
  amount          integer not null check (amount > 0),  -- disalin saat dicatat; tidak ikut berubah kalau harga diubah
  paid_on         date,                               -- null kalau dibayar tunai dan tanggal tidak dicatat
  proof_id        integer unique references proofs (id),
  idempotency_key uuid unique,
  recorded_by     integer not null references users (id),
  recorded_at     timestamptz not null default now(),
  voided_at       timestamptz,
  voided_by       integer references users (id),
  check ((voided_at is null) = (voided_by is null))
);
-- Satu pembayaran aktif per penghuni per bulan. Restore yang bentrok -> 409 dengan pesan jelas.
create unique index payments_one_active
  on payments (tenancy_id, period) where voided_at is null;

create table audit_log (
  id            bigint generated always as identity primary key,
  at            timestamptz not null default now(),
  actor_user_id integer references users (id),        -- null = publik (kirim bukti) atau sistem
  action        text not null,                        -- 'payment.create', 'payment.void', 'proof.accept', ...
  entity        text not null,
  entity_id     integer,
  data          jsonb not null default '{}'           -- ringkasan sebelum/sesudah; tidak pernah berisi PIN/token
);
create index audit_log_entity on audit_log (entity, entity_id);
