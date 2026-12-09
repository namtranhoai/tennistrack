# Deploy TennisTrack lên server riêng (tennistrack.namtran.ca)

Kiến trúc (không còn dùng Supabase):

```
Trình duyệt ──https──> nginx trên host (tennistrack.namtran.ca)
                         ├─ /api, /uploads ─> container api (Node, 127.0.0.1:3001) ─> PostgreSQL trên server
                         └─ mọi đường dẫn khác ─> container web (nginx + file React, 127.0.0.1:8080)
```

- **api** (`server/`): đăng nhập bằng email/mật khẩu (cookie phiên), kiểm tra quyền theo team, đọc/ghi PostgreSQL, lưu ảnh avatar.
- **web**: file tĩnh của app React; mọi đường dẫn như `/t/<token>`, `/dashboard/players` đều trả về `index.html`.
- Quyền truy cập (trước đây là RLS của Supabase) nằm trong `server/src/policies.ts`: người dùng chỉ thấy và sửa được dữ liệu của team mình đã được duyệt.

## 1. Chuẩn bị PostgreSQL

```bash
sudo -u postgres psql
```
```sql
create user tennistrack with password 'MAT_KHAU_MANH';
create database tennistrack owner tennistrack;
\c tennistrack
create extension if not exists citext;   -- cần quyền superuser, nên chạy ở đây
\q
```

Nếu PostgreSQL chạy trong Docker, đảm bảo nó mở cổng ra `localhost:5432` của server (container `api` dùng mạng host nên kết nối qua `localhost`).

## 2. Lấy code và cấu hình

```bash
git clone https://github.com/namtranhoai/tennistrack.git
cd tennistrack
cp .env.example .env
nano .env
```

Điền trong `.env`:

| Biến | Giá trị |
| --- | --- |
| `DATABASE_URL` | `postgresql://tennistrack:MAT_KHAU_MANH@localhost:5432/tennistrack` |
| `JWT_SECRET` | chuỗi ngẫu nhiên, tạo bằng `openssl rand -hex 32` |
| `APP_PORT` / `API_PORT` | để mặc định `8080` / `3001`, đổi nếu đã có dịch vụ khác dùng |

## 3. Tạo bảng

**Cách 1: chuyển toàn bộ dữ liệu cũ từ Supabase** (người dùng giữ nguyên mật khẩu):

1. Vào Supabase > **Connect** (hoặc Project Settings > Database), copy **Session pooler connection string**, thay `[YOUR-PASSWORD]` bằng mật khẩu database.
2. Trên server (cần `postgresql-client`):
   ```bash
   export SUPABASE_DB_URL='postgresql://postgres.xxxx:MAT_KHAU@aws-0-xx.pooler.supabase.com:5432/postgres'
   export DATABASE_URL='postgresql://tennistrack:MAT_KHAU_MANH@localhost:5432/tennistrack'
   bash server/scripts/import-from-supabase.sh
   ```
   Script tự tạo bảng, chép người dùng, team, cầu thủ, trận đấu, giải đấu, Elo, rồi đặt lại bộ đếm id.
   Ảnh avatar cũ vẫn trỏ tới Supabase Storage và vẫn hiện được chừng nào project Supabase còn.

**Cách 2: bắt đầu database trống:**

```bash
psql "postgresql://tennistrack:MAT_KHAU_MANH@localhost:5432/tennistrack" -f server/db/schema.sql
```

Sau khi import hoặc tạo bảng, vào app > **Rankings > Recalculate** một lần để tính Elo.

## 4. Chạy app

```bash
docker compose up -d --build
curl -s http://127.0.0.1:3001/api/health    # {"ok":true}
curl -I http://127.0.0.1:8080               # 200
```

## 5. Domain + HTTPS

1. DNS: tạo bản ghi `A` tên `tennistrack` trong domain `namtran.ca`, trỏ về IP public của server.
2. nginx trên host:
   ```bash
   sudo cp deploy/nginx-host.conf /etc/nginx/sites-available/tennistrack
   sudo ln -s /etc/nginx/sites-available/tennistrack /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d tennistrack.namtran.ca
   ```
   (Chưa có certbot: `sudo apt install certbot python3-certbot-nginx`.)

Cookie đăng nhập chỉ gửi qua HTTPS, nên phải có bước certbot thì mới đăng nhập được trên domain.

## Cập nhật phiên bản mới

```bash
git pull && docker compose up -d --build
```

Nếu có thay đổi schema: `psql "$DATABASE_URL" -f server/db/schema.sql` (chạy lại an toàn).

## Sao lưu

```bash
pg_dump "postgresql://tennistrack:MAT_KHAU_MANH@localhost:5432/tennistrack" > backup-$(date +%F).sql
docker run --rm -v tennistrack_uploads:/u -v "$PWD":/b alpine tar czf /b/uploads-$(date +%F).tgz -C /u .
```

(Tên volume có thể khác, xem `docker volume ls`.)

## Kiểm tra sau khi deploy

- Đăng ký / đăng nhập được, tạo hoặc vào team.
- Tạo cầu thủ, upload avatar, nhập kết quả trận.
- Mở thẳng một link giải đấu công khai `/t/<token>` trong tab ẩn danh.
- Reload ở `/dashboard/players` không bị 404.

## Chạy ở máy local (phát triển)

```bash
cd server && npm install
DATABASE_URL=postgresql://... JWT_SECRET=$(openssl rand -hex 32) COOKIE_SECURE=false npm run dev
# terminal khác, ở thư mục gốc:
npm run dev      # Vite chuyển /api và /uploads sang 127.0.0.1:3001
```
