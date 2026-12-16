-- Local check for migration 058 (run setup, then the migration twice, then this file as postgres).
-- Expected: run A takes the lock; run B can't while it is held; after it expires B takes it;
-- A's late release does NOT remove B's lock; B's own release does; members can't call the functions.
\set ON_ERROR_STOP 0
set role service_role;
select 'A acquires', (select try_acquire_worker_lock_owned('tick', 5, '00000000-0000-0000-0000-00000000000a')) is not null as ok;
select 'B blocked while held', (select try_acquire_worker_lock_owned('tick', 5, '00000000-0000-0000-0000-00000000000b')) is null as ok;
reset role;
update worker_locks set locked_until = now() - interval '1 second' where lock_key = 'tick';
set role service_role;
select 'B acquires after expiry', (select try_acquire_worker_lock_owned('tick', 60, '00000000-0000-0000-0000-00000000000b')) = '00000000-0000-0000-0000-00000000000b' as ok;
select 'A late release refused', release_worker_lock_owned('tick', '00000000-0000-0000-0000-00000000000a') = false as ok;
select 'B lock still there', exists(select 1 from worker_locks where lock_key='tick' and owner_token='00000000-0000-0000-0000-00000000000b') as ok;
select 'B release works', release_worker_lock_owned('tick', '00000000-0000-0000-0000-00000000000b') as ok;
select 'old acquire still works', try_acquire_worker_lock('tick', 5) as ok;
select release_worker_lock('tick');
select 'old release still works', not exists(select 1 from worker_locks where lock_key='tick') as ok;
select 'random token when none given', (select try_acquire_worker_lock_owned('other', 5)) is not null as ok;
reset role;
set role authenticated;
select 'member call (expect permission denied)', try_acquire_worker_lock_owned('x', 5);
reset role;
