# Deploy TennisTrack lên server namtran.ca (tennistrack.namtran.ca)

Viết theo cách server đang chạy: mọi thứ trong Docker dưới `/srv/hosting`, Cloudflare Tunnel đưa traffic vào
**nginx-proxy-manager**, PostgreSQL 17 là container `postgresql` trên mạng `database-network`.

```
Trình duyệt ─https─> Cloudflare ─tunnel─> cloudflared ─> nginx-proxy-manager (hosting-network)
    ─> tennistrack-web:80  (nginx + app React)
          ├─ /api, /uploads ─> tennistrack-api:3001 (Node, mạng riêng tennistrack-internal)
          │                         └─> postgresql:5432 (database-network)
          └─ còn lại ─> file tĩnh, mọi đường dẫn trả về index.html
```

Không mở cổng nào ra host (cổng 3001 trên host đang là uptime-kuma, không bị đụng).
Quyền truy cập dữ liệu theo team nằm trong `server/src/policies.ts`.

## 1. Tạo database và user trong PostgreSQL

```bash
docker exec -it postgresql psql -U postgres
```
```sql
create user tennistrack with password 'MAT_KHAU_MANH';
create database tennistrack owner tennistrack;
\c tennistrack
create extension if not exists citext;
\q
```

## 2. Lấy code và cấu hình

```bash
cd /srv/hosting/websites
git clone https://github.com/namtranhoai/tennistrack.git tennistrack.namtran.ca
cd tennistrack.namtran.ca
cp .env.example .env
nano .env
chmod 600 .env
```

| Biến | Giá trị |
| --- | --- |
| `DATABASE_URL` | `postgresql://tennistrack:MAT_KHAU_MANH@postgresql:5432/tennistrack` |
| `JWT_SECRET` | chuỗi ngẫu nhiên: `openssl rand -hex 32` |
| `SYSTEM_ADMIN_EMAILS` | (tuỳ chọn) email của **super admin**, cách nhau bằng dấu phẩy. Super admin mở được trang `/system`: xem mọi team và mọi tài khoản, quản lý thành viên của bất kỳ team nào, reset mật khẩu, khoá / mở khoá tài khoản, và xem **toàn bộ** nhật ký hoạt động. Mọi thao tác đều được ghi vào nhật ký. Admin của team luôn xem được hoạt động của team mình. |
| `ACTIVITY_RETENTION_DAYS` | (tuỳ chọn) số ngày giữ nhật ký hoạt động, mặc định `180` |
| `RESEND_API_KEY` | (tuỳ chọn) API key của Resend, dùng cho email "Quên mật khẩu" |
| `MAIL_FROM` | (tuỳ chọn) người gửi, ví dụ `TennisTrack <no-reply@namtran.ca>`; domain phải được xác minh trong Resend |
| `NOTIFY_TIMEZONE` | (tuỳ chọn) múi giờ của CLB cho nhắc giải "ngày mai" và giờ gửi tổng kết, mặc định `America/Regina` (giờ Saskatoon, không đổi giờ mùa hè) |
| `DIGEST_HOUR` | (tuỳ chọn) giờ địa phương gửi email tổng kết, mặc định `8` |
| `APP_URL` | (nên đặt) địa chỉ công khai của app, ví dụ `https://tennistrack.namtran.ca`; link trong email và ảnh xem trước khi chia sẻ link giải đấu trỏ về đây |

**Email "Quên mật khẩu" (Resend).** Chỉ bật khi có đủ cả 3 biến trên; thiếu thì trang đăng nhập ghi "hãy nhờ admin của team reset mật khẩu".

1. Tạo tài khoản ở resend.com.
2. **Domains → Add Domain**: thêm `namtran.ca` (hoặc subdomain như `mail.namtran.ca`), rồi thêm các bản ghi DNS (SPF/DKIM) Resend đưa ra vào DNS của domain. Chờ trạng thái **Verified**.
3. **API Keys → Create API Key**, quyền **Sending access** (có thể giới hạn cho domain trên). Dán vào `RESEND_API_KEY` trong `.env` (không commit file này).
4. Đặt `MAIL_FROM` dùng địa chỉ trên domain đã xác minh, `APP_URL` là domain của app, rồi `docker compose up -d`.
5. Thử: bấm "Forgot your password?" ở trang đăng nhập. Nếu không nhận được mail, xem `docker logs tennistrack-api` (lỗi từ Resend như key sai hay domain chưa xác minh được ghi ở đó).

Link đặt lại mật khẩu dùng được 1 lần và hết hạn sau 60 phút (`RESET_TOKEN_MINUTES`). Mỗi tài khoản nhận tối đa 1 email mỗi 2 phút.

## 3. Tạo bảng

```bash
docker run --rm -i --network database-network postgres:17-bookworm \
  psql 'postgresql://tennistrack:MAT_KHAU_MANH@postgresql:5432/tennistrack' < server/db/schema.sql
```

## 4. Chạy app

```bash
docker compose up -d --build
docker logs tennistrack-api --tail 20
```

## 5. Domain

1. **nginx-proxy-manager** (mở `http://127.0.0.1:81` qua SSH tunnel: `ssh -L 8181:127.0.0.1:81 namtran@100.72.21.7`, rồi vào `http://localhost:8181`):
   Add Proxy Host → Domain `tennistrack.namtran.ca`, Scheme `http`, Forward Hostname `tennistrack-web`, Port `80`.
   Làm giống các host `lab.namtran.ca`, `wp.namtran.ca` đang có.
2. **Cloudflare Zero Trust** > Networks > Tunnels > tunnel đang dùng > Public Hostname:
   thêm `tennistrack.namtran.ca` trỏ tới cùng service như các subdomain kia (nginx-proxy-manager).
   Nếu tunnel đã có wildcard `*.namtran.ca` thì bỏ qua bước này.

HTTPS do Cloudflare lo, nên cookie đăng nhập (chỉ gửi qua HTTPS) hoạt động bình thường.
Sau khi vào được, mở **Rankings > Recalculate** một lần để tính Elo.

## Cập nhật phiên bản mới

```bash
cd /srv/hosting/websites/tennistrack.namtran.ca
git pull && docker compose up -d --build
```

Nếu có thay đổi schema, chạy lại lệnh ở bước 3b (an toàn khi chạy lại).

## Thông báo và email tổng kết

- **Trong app**: chuông ở góc trên (thanh bên trên máy tính, thanh xanh trên điện thoại) với số chưa đọc; trang `/dashboard/notifications`; cài đặt ở `/dashboard/settings/notifications`. Hoạt động ngay, không cần cấu hình.
- **Ai nhận gì**: kết quả trận của mình, thay đổi thứ hạng, giải mới của team, nhắc giải vào ngày hôm trước (từ 8 giờ sáng), được thêm vào team / yêu cầu được duyệt, và (cho admin) có người xin vào team. "Trận của mình" dựa vào người chơi đã liên kết với tài khoản (nút **This is me** ở My Profile, hoặc admin liên kết trên trang người chơi).
- **Email**: cần `RESEND_API_KEY`, `MAIL_FROM`, `APP_URL` như phần trên. Mỗi email có link hủy đăng ký (không cần đăng nhập) và hỗ trợ "Unsubscribe" một chạm của Gmail/Outlook.
- **Tổng kết**: hằng tuần (thứ Hai), hằng tháng (ngày 1, mặc định tắt) và tổng kết năm (1/1), lúc `DIGEST_HOUR` theo `NOTIFY_TIMEZONE`. Không gửi email trống. Mỗi người chỉ nhận 1 email cho mỗi kỳ, kể cả khi API khởi động lại (bảng `digest_runs`); email được gửi lần lượt cách nhau 0,6 giây để không vượt giới hạn của Resend.
- Bộ chạy nền nằm ngay trong container API (30 giây một lần), không cần cron. Chạy 2 container API cùng lúc cũng không gửi trùng.
- Cần chạy lại `schema.sql` (bảng `notifications`, `notification_prefs`, `notification_jobs`, `digest_runs`). Thông báo cũ hơn 180 ngày tự xoá (`NOTIFICATION_RETENTION_DAYS`).
- Thử: vào cài đặt thông báo, bấm **Preview** để xem email tổng kết, hoặc **Email me a preview** để gửi thử cho chính mình.

## Ảnh xem trước khi chia sẻ link (Facebook, Zalo, Messenger, X...)

- **Mọi trang**: `index.html` có sẵn thẻ Open Graph / Twitter và ảnh `public/og-image.png` (1200×630). Địa chỉ tuyệt đối trong các thẻ này lấy lúc build từ `VITE_SITE_URL` (mặc định `https://tennistrack.namtran.ca`); đổi domain thì đặt biến này khi build web.
- **Link giải đấu công khai `/t/<token>`**: nginx (`deploy/nginx.conf`) chạy `index.html` qua SSI và lấy tên giải, ngày, địa điểm, số trận đã đánh từ API (`/api/share/meta/t/<token>`), kèm ảnh vẽ riêng cho giải (`/api/share/image/t/<token>.png`). API lỗi hoặc link đã tắt thì dùng thẻ mặc định. Các trang này có `noindex` để Google không đưa giải đấu lên kết quả tìm kiếm.
- **Trang cá nhân công khai `/p/<token>`** (khi người chơi hoặc admin bật "Share public profile"): giống trên, thẻ lấy từ `/api/share/meta/p/<token>`, ảnh `/api/share/image/p/<token>.png` vẽ tên, ảnh đại diện, thành tích, phong độ và Elo. Cần nginx mới (`deploy/nginx.conf`) và chạy lại schema (cột `players.user_id`, `players.public_token`).
- Vẽ lại ảnh mặc định sau khi đổi thiết kế: `cd server && npx tsx scripts/render-og.ts` (ghi đè `public/og-image.png`).
- **Facebook / Messenger / Zalo lưu ảnh cũ** khá lâu. Sau khi deploy, dán link vào [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) và bấm **Scrape Again**; LinkedIn có [Post Inspector](https://www.linkedin.com/post-inspector/). Ảnh của mỗi giải có tham số `?v=` đổi theo kết quả, nên lần chia sẻ sau tự lấy ảnh mới.

## Sao lưu

```bash
docker exec postgresql pg_dump -U postgres tennistrack > tennistrack-$(date +%F).sql
docker run --rm -v tennistrack_uploads:/u -v "$PWD":/b alpine tar czf /b/uploads-$(date +%F).tgz -C /u .
```

(Ảnh avatar và poster giải đấu nằm trong volume Docker `tennistrack_uploads`, thư mục `avatars/` và `posters/`.)

## Xóa dữ liệu trận đấu cũ

Script `server/db/maintenance/clear-matches-before.sql` xóa trận và giải trước 2026-12-01 của mọi team (đổi mốc bằng `-v cutoff=YYYY-MM-DD`); giữ nguyên người chơi, tài khoản, team. **Sao lưu trước** (lệnh ở trên), vì không hoàn tác được.

```bash
# Chạy thử: chỉ in số lượng, không thay đổi gì
docker exec -i postgresql psql -U postgres -d tennistrack < server/db/maintenance/clear-matches-before.sql
# Xóa thật
docker exec -i postgresql psql -U postgres -d tennistrack -v confirm=yes < server/db/maintenance/clear-matches-before.sql
```

Sau đó mở **Rankings > Recalculate** ở từng team để tính lại Elo.

## Kiểm tra sau khi deploy

- Đăng ký / đăng nhập, tạo hoặc vào team.
- Tạo cầu thủ, upload avatar, nhập kết quả trận, xem Rankings.
- Mở thẳng link giải đấu công khai `/t/<token>` trong tab ẩn danh.
- `curl -s https://tennistrack.namtran.ca/t/<token> | grep og:` ra tên giải (không phải thẻ mặc định).
- Reload ở `/dashboard/players` không bị 404.

## Test backend

Cần một database **trống** dùng riêng cho test:

```bash
cd server && npm install
TEST_DATABASE_URL=postgresql://user:pass@host:5432/tennistrack_test npm test
```

## Phát triển ở máy local

```bash
cd server && npm install
DATABASE_URL=postgresql://... JWT_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false npm run dev
# terminal khác, ở thư mục gốc:
npm run dev      # Vite chuyển /api và /uploads sang 127.0.0.1:3001
```
