-- 0002: id numerik untuk sesi (dipakai halaman admin untuk mencabut sesi tanpa membuka token_hash)
-- dan indeks untuk query yang sering dipakai. Semua perubahan bersifat menambah (aman untuk versi sebelumnya).
alter table sessions add column id integer generated always as identity unique;

create index tenancies_room on tenancies (room_id);
create index payments_tenancy on payments (tenancy_id);
create index proofs_room_created on proofs (room_id, created_at);
create index proofs_created on proofs (created_at);

-- Satu bukti hanya boleh menjadi satu pembayaran *aktif*. Pembayaran dari bukti yang di-reset tetap
-- menyimpan proof_id (jejak), sehingga unique penuh akan menghalangi bukti itu disetujui lagi.
alter table payments drop constraint payments_proof_id_key;
create unique index payments_one_active_per_proof on payments (proof_id) where voided_at is null;
