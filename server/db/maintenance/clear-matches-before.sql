-- =====================================================================
-- Xóa dữ liệu trận đấu trước một ngày (mặc định: trước 2026-12-01), mọi team.
--
-- Chạy thử (không thay đổi gì, chỉ in ra số lượng sẽ xóa):
--   psql "$DATABASE_URL" -f server/db/maintenance/clear-matches-before.sql
-- Xóa thật (hãy backup bằng pg_dump trước, vì không hoàn tác được):
--   psql "$DATABASE_URL" -v confirm=yes -f server/db/maintenance/clear-matches-before.sql
-- Đổi mốc ngày: thêm  -v cutoff=2027-01-01
--
-- XÓA:
--   * Trận có match_date < cutoff (mọi trạng thái), kèm người chơi trong trận,
--     set và thống kê từng set.
--   * Giải có event_date < cutoff, kèm các cặp đấu. Giải còn trận từ cutoff
--     trở đi thì được giữ lại.
--   * Thông báo và việc chờ gửi thông báo trỏ tới các trận/giải đã xóa.
--   * Toàn bộ lịch sử Elo của team bị ảnh hưởng, vì điểm các trận sau được tính
--     nối tiếp từ các trận đã xóa. Vào Rankings > Recalculate để tính lại.
-- GIỮ NGUYÊN: người chơi, tài khoản, team, luật Elo, cài đặt thông báo,
--   nhật ký hoạt động, và mọi trận/giải từ cutoff trở đi.
--
-- Cần chạy bằng psql (dùng lệnh \if, \set), không chạy được trong pgAdmin.
-- =====================================================================
\set ON_ERROR_STOP on
\encoding UTF8
\if :{?cutoff}
\else
  \set cutoff 2026-12-01
\endif
\if :{?confirm}
\else
  \set confirm no
\endif

begin;

-- Chặn ghi trận/giải mới trong lúc chạy; người dùng vẫn xem được.
lock table tournaments, matches, rating_history in share row exclusive mode;

create temp table _old_matches on commit drop as
    select match_id, team_id from matches where match_date < :'cutoff'::date;

create temp table _old_tournaments on commit drop as
    select t.id, t.team_id from tournaments t
    where t.event_date < :'cutoff'::date
      and not exists (select 1 from matches m
                      where m.tournament_id = t.id and m.match_date >= :'cutoff'::date);

create temp table _teams on commit drop as
    select distinct team_id from _old_matches where team_id is not null;

create temp table _kept on commit drop as
    select match_id from matches where match_date >= :'cutoff'::date;

\echo
\echo '== Sẽ xóa, theo team (trước ngày' :cutoff') =='
select t.name as team,
       (select count(*) from _old_matches o where o.team_id = t.id)     as tran_xoa,
       (select count(*) from matches m
         where m.team_id = t.id and m.match_date >= :'cutoff'::date)    as tran_giu,
       (select count(*) from _old_tournaments o where o.team_id = t.id) as giai_xoa,
       (select count(*) from tournaments x where x.team_id = t.id
           and x.id not in (select id from _old_tournaments))           as giai_giu
from teams t order by t.name;

\echo '== Trường hợp cần xem lại: giải được giữ nhưng có trận bị xóa (trống = không có) =='
select t.id, t.name, t.event_date, count(*) as tran_xoa
from tournaments t
join matches m on m.tournament_id = t.id
join _old_matches o on o.match_id = m.match_id
where t.id not in (select id from _old_tournaments)
group by t.id order by t.event_date;

\echo '== Đang xóa =='
delete from notifications
 where (type = 'match_result'
        and data->>'match_id' in (select match_id::text from _old_matches))
    or (type in ('tournament_new', 'tournament_soon')
        and data->>'tournament_id' in (select id::text from _old_tournaments));

delete from notification_jobs
 where (kind = 'match' and ref in (select match_id::text from _old_matches))
    or (kind = 'tournament_new' and ref in (select id::text from _old_tournaments));

delete from rating_history where team_id in (select team_id from _teams);

-- match_players, sets và set_player_*_stats tự xóa theo (on delete cascade).
delete from matches where match_id in (select match_id from _old_matches);

-- tournament_pairs tự xóa theo.
delete from tournaments where id in (select id from _old_tournaments);

-- Kiểm tra: không mất trận nào từ cutoff trở đi, không còn sót trận cũ.
do $$
begin
    if exists (select 1 from _kept k where not exists (select 1 from matches m where m.match_id = k.match_id)) then
        raise exception 'Có trận sau mốc ngày bị xóa nhầm. Đã hủy, không thay đổi gì.';
    end if;
    if (select count(*) from matches) <> (select count(*) from _kept) then
        raise exception 'Còn sót trận cũ. Đã hủy, không thay đổi gì.';
    end if;
end $$;

select :'confirm' = 'yes' as do_commit \gset
\if :do_commit
  commit;
  \echo
  \echo 'ĐÃ XÓA. Vào Rankings > Recalculate ở từng team để tính lại Elo.'
\else
  rollback;
  \echo
  \echo 'CHẠY THỬ: chưa thay đổi gì. Thêm  -v confirm=yes  để xóa thật.'
\endif
