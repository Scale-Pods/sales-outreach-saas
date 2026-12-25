-- Shows the hole 083 closes: customer B adds themselves to customer A's workspace as owner.
begin;
set local role authenticated;
set local request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
insert into public.workspace_members values ('a0000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-00000000000b', 'owner');
select case when count(*) = 2 then 'CONFIRMED before 083: B can join A as owner and sees A' else 'not reproduced' end as before from public.workspaces;
rollback;
