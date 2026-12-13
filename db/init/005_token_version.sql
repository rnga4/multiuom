-- Logout mencabut refresh token: token lama tidak berlaku setelah token_version naik.
-- Access token tetap hidup sampai 15 menit karena tidak dicek ke DB tiap request.
alter table users add column if not exists token_version integer not null default 1;
