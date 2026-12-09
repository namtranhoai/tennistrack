# Deploy TennisTrack lên server riêng

Ứng dụng là SPA tĩnh (React + Vite). Backend vẫn là Supabase hosted, nên server chỉ cần phục vụ file tĩnh.
Điều bắt buộc duy nhất: mọi đường dẫn (ví dụ `/t/<token>`, `/dashboard/players`) phải trả về `index.html` (SPA fallback),
nếu không thì mở link trực tiếp sẽ bị 404.

## 0. Trước khi deploy

1. Chạy 2 migration trong Supabase SQL editor, theo thứ tự:
   - `supabase/migrations/20261209000000_elo_rankings.sql`
   - `supabase/migrations/20261210000000_tournaments.sql`
2. Vào **Supabase > Authentication > URL Configuration**: đặt **Site URL** là domain mới
   `https://tennistrack.namtran.ca` và thêm nó vào **Redirect URLs**.
3. Chuẩn bị 2 biến môi trường (xem `.env.example`):

| Biến | Lấy ở đâu |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase > Project Settings > API > Project URL |
| `VITE_SUPABASE_ANON_KEY` | Supabase > Project Settings > API > anon public key |

Hai giá trị này được đóng vào bundle lúc build (đổi giá trị thì phải build lại).

## Cách A: Docker + nginx trên host (khuyên dùng) — `tennistrack.namtran.ca`

**1. DNS:** ở nơi quản lý domain `namtran.ca`, tạo bản ghi `A` tên `tennistrack` trỏ về IP public của server.

**2. Chạy app bằng Docker** (container chỉ mở ở `127.0.0.1:8080`, bên ngoài không truy cập trực tiếp được):

```bash
git clone https://github.com/namtranhoai/tennistrack.git
cd tennistrack
cp .env.example .env      # điền 2 biến Supabase; đổi APP_PORT nếu 8080 đã bị dùng
docker compose up -d --build
curl -I http://127.0.0.1:8080   # phải trả về 200
```

**3. nginx trên host làm reverse proxy + HTTPS** (file `deploy/nginx-host.conf`; nếu đổi `APP_PORT` thì sửa `proxy_pass` cho khớp):

```bash
sudo cp deploy/nginx-host.conf /etc/nginx/sites-available/tennistrack
sudo ln -s /etc/nginx/sites-available/tennistrack /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d tennistrack.namtran.ca   # cấp SSL Let's Encrypt và tự chuyển http -> https
```

(Chưa có certbot: `sudo apt install certbot python3-certbot-nginx`.)

**Cập nhật phiên bản mới:**

```bash
git pull && docker compose up -d --build
```

## Cách B: nginx trực tiếp (không Docker)

1. Build (trên máy bạn hoặc trên server, cần Node 20+):
   ```bash
   npm ci
   npm run build          # đọc biến từ .env
   ```
2. Copy thư mục `dist/` lên server, ví dụ `/var/www/tennistrack`:
   ```bash
   rsync -av --delete dist/ user@server:/var/www/tennistrack/
   ```
3. Copy `deploy/nginx.conf` vào `/etc/nginx/sites-available/tennistrack`, sửa:
   - `server_name` thành domain của bạn
   - `root` thành `/var/www/tennistrack`
4. Bật site và reload:
   ```bash
   sudo ln -s /etc/nginx/sites-available/tennistrack /etc/nginx/sites-enabled/
   sudo nginx -t && sudo systemctl reload nginx
   ```
5. HTTPS: `sudo certbot --nginx -d tennistrack.namtran.ca`

## Kiểm tra sau khi deploy

- Mở trang chủ, đăng nhập được.
- Mở thẳng một link giải đấu công khai `/t/<token>` trong tab mới (kiểm tra SPA fallback).
- Reload ở trang con bất kỳ (ví dụ `/dashboard/players`) không bị 404.
