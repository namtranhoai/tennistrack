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

## Quyền sửa trận, thùng rác và Elo

- Thứ tự: `git pull`, chạy lại `schema.sql` (cột `matches.created_by`, bảng `deleted_items`), rồi mới `docker compose up -d --build`.
- Member sửa được trận do mình nhập và trận của giải đấu; xoá trận và người chơi là việc của admin. Trận cũ lấy người nhập từ nhật ký hoạt động; trận không rõ ai nhập thì chỉ admin sửa được.
- Trận và người chơi đã xoá nằm ở **Recently deleted** trên trang Team Admin, admin khôi phục được trong 90 ngày. Xoá cả giải đấu thì không khôi phục được.
- Elo do server tính lại sau mỗi lần lưu, trình duyệt không ghi được Elo nữa.

## Xác nhận kết quả

- Thứ tự: `git pull`, chạy lại `schema.sql` (bảng `match_confirmations`), rồi `docker compose up -d --build`.
- Người chơi đã liên kết tài khoản ở phía bên kia được hỏi kết quả có đúng không (trận trong 30 ngày gần nhất, trừ trận của giải đấu). Họ xác nhận hoặc báo sai trên trang trận đấu.
- Khi có báo sai, người nhập trận và admin nhận thông báo. Sửa kết quả thì đối thủ được hỏi lại; admin cũng có thể giữ nguyên kết quả. Elo vẫn tính theo kết quả đang lưu, không chờ xác nhận.

## Dùng khi mạng yếu

- Thứ tự: `git pull`, chạy lại `schema.sql` (cột `matches.client_id`), rồi `docker compose up -d --build`.
- Ai đã mở app bằng trình duyệt đó một lần thì lần sau mở được cả khi mất mạng, với dữ liệu xem lần trước (giữ tối đa 14 ngày, đăng xuất là xoá). Chỉ chạy qua HTTPS.
- Tỷ số, set mới, số liệu trực tiếp và **Quick Result** được ghi trên máy trước, rồi tự gửi khi có mạng. Tạo trận bằng form đầy đủ, sửa trận và giải đấu vẫn cần mạng.
- Hai người cùng ghi số liệu của một người chơi trong một set thì bản gửi sau cùng được giữ.
- `/sw.js` phải luôn được tải mới (nginx đã gửi `Cache-Control: no-cache`). Nếu Cloudflare có luật cache mọi thứ thì loại `/sw.js` ra.

## Tổ chức giải đấu

- Cần chạy lại `schema.sql` (bảng `tournament_events`, `tournament_entry_contacts`, cột mới của `tournaments`, `tournament_pairs`, `matches`). Giải cũ được chuyển sang cấu trúc mới tự động, giữ nguyên cặp đấu, lịch và kết quả. Sau đó build lại cả web và api.
- Người ngoài đăng ký qua link công khai `/t/<token>`, không cần tài khoản. Email xác nhận cho người đăng ký dùng chung cấu hình Resend và `APP_URL` ở trên; chưa cấu hình thì đăng ký vẫn chạy, người đăng ký giữ link riêng hiện trên màn hình.
- Số điện thoại và email của người đăng ký chỉ admin và member của team xem được.

## Ảnh xem trước khi chia sẻ link (Facebook, Zalo, Messenger, X...)

- **Mọi trang**: `index.html` có sẵn thẻ Open Graph / Twitter và ảnh `public/og-image.png` (1200×630). Địa chỉ tuyệt đối trong các thẻ này lấy lúc build từ `VITE_SITE_URL` (mặc định `https://tennistrack.namtran.ca`); đổi domain thì đặt biến này khi build web.
- **Link giải đấu công khai `/t/<token>`**: nginx (`deploy/nginx.conf`) chạy `index.html` qua SSI và lấy tên giải, ngày, địa điểm, số trận đã đánh từ API (`/api/share/meta/t/<token>`), kèm ảnh vẽ riêng cho giải (`/api/share/image/t/<token>.png`). API lỗi hoặc link đã tắt thì dùng thẻ mặc định. Các trang này có `noindex` để Google không đưa giải đấu lên kết quả tìm kiếm.
- **Trang cá nhân công khai `/p/<token>`** (khi người chơi hoặc admin bật "Share public profile"): giống trên, thẻ lấy từ `/api/share/meta/p/<token>`, ảnh `/api/share/image/p/<token>.png` vẽ tên, ảnh đại diện, thành tích, phong độ và Elo. Cần nginx mới (`deploy/nginx.conf`) và chạy lại schema (cột `players.user_id`, `players.public_token`).
- Vẽ lại ảnh mặc định sau khi đổi thiết kế: `cd server && npx tsx scripts/render-og.ts` (ghi đè `public/og-image.png`).
- **Facebook / Messenger / Zalo lưu ảnh cũ** khá lâu. Sau khi deploy, dán link vào [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) và bấm **Scrape Again**; LinkedIn có [Post Inspector](https://www.linkedin.com/post-inspector/). Ảnh của mỗi giải có tham số `?v=` đổi theo kết quả, nên lần chia sẻ sau tự lấy ảnh mới.

## Sao lưu

`deploy/backup.sh` lưu database và ảnh (avatar, poster trong volume `tennistrack_uploads`) vào `/srv/hosting/backups/tennistrack/<ngày_giờ>/`. Giữ 14 bản hằng ngày và bản ngày mùng 1 của 12 tháng gần nhất.

**Bật sao lưu hằng đêm** (user chạy lệnh phải dùng được `docker`):

```bash
sudo mkdir -p /srv/hosting/backups/tennistrack && sudo chown "$USER" /srv/hosting/backups/tennistrack
cd /srv/hosting/websites/tennistrack.namtran.ca
deploy/backup.sh          # chạy thử một lần
deploy/backup.sh check    # khôi phục bản mới nhất vào database tạm, đếm số dòng rồi xoá database tạm
crontab -e
```

Thêm dòng này (3 giờ 30 sáng, theo giờ của server):

```
30 3 * * * /srv/hosting/websites/tennistrack.namtran.ca/deploy/backup.sh >> /srv/hosting/backups/tennistrack/backup.log 2>&1
```

**Thêm bản sao ngoài server.** Không có bước này thì hỏng ổ cứng là mất cả bản sao lưu. Cài [rclone](https://rclone.org/install/), chạy `rclone config` để nối với nơi lưu (Google Drive, Backblaze B2...), rồi tạo thêm một remote loại `crypt` bọc bên ngoài để file được mã hoá, vì bản sao lưu có email và mật khẩu đã băm. Cất mật khẩu của remote `crypt` ở nơi khác ngoài server: thiếu nó thì không mở được bản sao. Sau đó tạo `deploy/backup.env` (không commit):

```bash
BACKUP_REMOTE=tennistrack-crypt:         # tên remote crypt của rclone
BACKUP_PING_URL='http://...'             # (tuỳ chọn) link "Push" của Uptime Kuma, báo khi một đêm không có bản sao lưu
```

Script không xoá bản cũ trên remote.

**Khôi phục thật** (ghi đè toàn bộ dữ liệu hiện tại, nên chạy `deploy/backup.sh` trước):

```bash
B=/srv/hosting/backups/tennistrack/2026-12-22_033000    # bản muốn khôi phục
docker compose stop api
docker exec -i postgresql pg_restore -U postgres -d tennistrack --clean --if-exists --single-transaction < $B/database.dump
docker run --rm -i -v tennistrack_uploads:/uploads alpine tar xzf - -C /uploads < $B/uploads.tar.gz
docker compose start api
```

Trên server mới: tạo user và database như bước 1, chạy `docker compose create` để có volume, rồi làm như trên.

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
