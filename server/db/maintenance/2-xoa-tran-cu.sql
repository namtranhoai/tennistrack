-- BƯỚC 2: XÓA THẬT trận và giải trước ngày 2026-12-01, mọi team.
-- Sao lưu và chạy 1-xem-truoc-tran-cu.sql trước, vì xóa rồi không hoàn tác được.
-- Đổi 'NO' thành 'YES' ở dòng v_confirm rồi chạy. Cả khối là một lệnh duy nhất:
-- hoặc xóa trọn vẹn, hoặc báo lỗi và không thay đổi gì.
-- XÓA: trận cũ (mọi trạng thái) kèm người chơi trong trận, set, thống kê. Giải cũ kèm cặp đấu
--   (giải còn trận từ mốc ngày trở đi thì giữ). Thông báo trỏ tới các trận, giải đó.
--   Toàn bộ lịch sử Elo của team bị ảnh hưởng: vào Rankings > Recalculate để tính lại.
-- GIỮ: người chơi, tài khoản, team, luật Elo, cài đặt, nhật ký hoạt động.
do $$
declare
    v_confirm text default 'NO';
    v_cutoff date default date '2026-12-01';
    v_matches bigint[];
    v_tournaments bigint[];
    v_teams uuid[];
    v_keep bigint;
    v_left bigint;
begin
    if v_confirm <> 'YES' then
        raise exception 'Chưa xóa gì. Đổi v_confirm thành YES rồi chạy lại.';
    end if;
    -- Chặn ghi trận/giải mới trong lúc chạy, người dùng vẫn xem được.
    lock table tournaments, matches, rating_history in share row exclusive mode;
    select coalesce(array_agg(match_id), '{}'), coalesce(array_agg(distinct team_id), '{}')
      into v_matches, v_teams from matches where match_date < v_cutoff;
    select coalesce(array_agg(t.id), '{}') into v_tournaments from tournaments t
     where t.event_date < v_cutoff
       and not exists (select 1 from matches m where m.tournament_id = t.id and m.match_date >= v_cutoff);
    select count(*) into v_keep from matches where match_date >= v_cutoff;
    delete from notifications
     where (type = 'match_result' and data->>'match_id' = any (cast(v_matches as text[])))
        or (type in ('tournament_new', 'tournament_soon') and data->>'tournament_id' = any (cast(v_tournaments as text[])));
    delete from notification_jobs
     where (kind = 'match' and ref = any (cast(v_matches as text[])))
        or (kind = 'tournament_new' and ref = any (cast(v_tournaments as text[])));
    delete from rating_history where team_id = any (v_teams);
    -- match_players, sets, set_player_*_stats và tournament_pairs tự xóa theo (on delete cascade).
    delete from matches where match_id = any (v_matches);
    delete from tournaments where id = any (v_tournaments);
    -- Kiểm tra: chỉ còn đúng các trận từ mốc ngày trở đi.
    select count(*) into v_left from matches;
    if v_left <> v_keep or exists (select 1 from matches where match_date < v_cutoff) then
        raise exception 'Số trận còn lại không khớp. Đã hủy, không thay đổi gì.';
    end if;
    raise notice 'ĐÃ XÓA % trận và % giải. Giữ lại % trận. Nhớ bấm Rankings > Recalculate.',
        cardinality(v_matches), cardinality(v_tournaments), v_left;
end $$;
