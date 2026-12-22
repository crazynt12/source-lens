# SourceLens — Tìm nguồn ảnh đa công cụ (SFW & NSFW 18+)

Ứng dụng web tìm nguồn gốc hình ảnh hỗ trợ đầy đủ **SFW** và **NSFW (18+)**, hoạt động mượt mà trên **Chrome Android, iOS và máy tính**.

- **Dùng ngay trên trình duyệt (GitHub Pages)**: `https://crazynt12.github.io/source-lens/`
- **Bản Full Backend (Node.js)**: Quét song song IQDB 2D, 3D IQDB, trace.moe, Danbooru / Yande.re / Konachan / e621 / Safebooru MD5, SauceNAO API và proxy thumbnail.

## Tính năng nổi bật

- **Chọn ảnh trực tiếp từ thư viện Android / máy tính** (chạm chọn tệp, kéo thả, `Ctrl + V`) hoặc dán **URL ảnh** (tự động tối ưu dung lượng ảnh khi tải lên).
- **Gửi thẳng ảnh (1 chạm — 7 bộ máy nhận diện mạnh nhất)**: **Yandex Images (18+)**, **SauceNAO (`db=999`)**, **Google Lens**, **IQDB (2D Booru)**, **3D IQDB (Cosplay 18+)**, **E-Hentai Visual (H-Manga/Doujinshi 18+)** và **Bing Visual Search** — gửi trực tiếp cả ảnh vừa cắt/xoay trên trang.
- **Quét trực tiếp trong trang (lọc độ khớp cao)**: **trace.moe** (chỉ hiện cảnh phim Anime & H-Anime khớp chuẩn `≥87%`, ẩn dự đoán rác) và **Danbooru Exact MD5**.
- **Tra cứu mã Hash tức thì (MD5 & SHA-1)**: **E-Hentai**, **ExHentai**, **Danbooru**, **Yande.re**, **Konachan**, **Safebooru**, **Gelbooru**, **Rule34**, **e621**, **Sankaku Channel**.
- **Chế độ NSFW 3 mức**: `SFW` · `18+ Mờ` (tự làm mờ ảnh xem trước) · `18+ Hiện`, kèm **Ẩn danh** và nút **Che ảnh**.
- **Tiền xử lý & Phân tích ảnh AI**: Cắt vùng cảm ứng (Crop), Lật ngang, Xoay 90° và trích xuất Prompt từ ảnh PNG tạo bởi **Stable Diffusion**, **NovelAI**, **ComfyUI**.

## Chạy cục bộ (Full Backend Node.js ≥ 20)

```bash
npm start
```

Mở `http://localhost:3456`.

## Triển khai miễn phí bản Full Backend (hiển thị kết quả Yandex + E-Hentai + IQDB + Booru + Anime ngay trong 1 trang)

### Cách 1: Vercel (Nhanh nhất, không ngủ đông, 30 giây)
1. Bấm link: https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fcrazynt12%2Fsource-lens
2. Đăng nhập bằng tài khoản GitHub `crazynt12` → bấm **Deploy**.
3. Sau ~30 giây, bạn mở trực tiếp link `https://source-lens-xxx.vercel.app` trên Chrome Android — toàn bộ nguồn web từ **Yandex Visual (ảnh thật, cosplay, 18+, mạng xã hội, 2D)**, **AI nhận diện tên nhân vật/từ khóa**, **E-Hentai Visual (Doujinshi/H-Manga)**, **Booru MD5**, **IQDB** và **trace.moe (≥87%)** sẽ hiện trực tiếp ngay trong trang!

### Cách 2: Render (Miễn phí)
1. Bấm link: https://render.com/deploy?repo=https://github.com/crazynt12/source-lens
2. Đăng nhập bằng GitHub → bấm **Apply**.
