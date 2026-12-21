-- BƯỚC 1: XEM TRƯỚC. Chỉ đọc, không thay đổi gì.
-- Đếm trận và giải trước ngày 2026-12-01 sẽ bị xóa bởi 2-xoa-tran-cu.sql.
-- Muốn đổi mốc ngày thì sửa ở cả hai file.
with cfg as (select date '2026-12-01' as cutoff),
old_t as (
    select t.id, t.team_id from tournaments t, cfg
    where t.event_date < cfg.cutoff
      and not exists (select 1 from matches m where m.tournament_id = t.id and m.match_date >= cfg.cutoff)
),
all_teams as (
    select id, name from teams
    union all
    select null, '(không thuộc team nào)'
)
select a.name as team,
       (select count(*) from matches m, cfg where m.team_id is not distinct from a.id and m.match_date < cfg.cutoff) as tran_se_xoa,
       (select count(*) from matches m, cfg where m.team_id is not distinct from a.id and m.match_date >= cfg.cutoff) as tran_giu_lai,
       (select count(*) from old_t o where o.team_id = a.id) as giai_se_xoa,
       (select count(*) from tournaments t where t.team_id = a.id and t.id not in (select id from old_t)) as giai_giu_lai,
       -- Giải được giữ nhưng mất một số trận cũ, thường là trống
       (select string_agg(distinct t.name, ', ') from tournaments t join matches m on m.tournament_id = t.id, cfg
         where t.team_id = a.id and m.match_date < cfg.cutoff and t.id not in (select id from old_t)) as giai_giu_nhung_mat_vai_tran
from all_teams a
order by a.id is null, a.name;
