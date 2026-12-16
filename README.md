# Vẽ Vui

Ứng dụng vẽ tranh biếm họa cho livestream hai màn hình. Người phát chọn một bình luận hoặc ảnh tham chiếu trong bảng điều khiển. Màn hình phát hiển thị đầu bút vẽ và tô tranh trên trang sổ dọc 9:16.

## Chạy trên máy

Yêu cầu Node.js 22 trở lên và npm.

```bash
npm ci
npm run dev
```

1. Mở [bảng điều khiển](http://localhost:3000), bấm **Mở màn hình live** và kéo cửa sổ live sang màn hình ghi hình.
2. Bấm **Chạy bài vẽ mẫu** để thử cả hai màn hình. Bài mẫu chạy không cần API key.
3. Trong phần mềm livestream, đặt canvas dọc 9:16, ví dụ 1080 × 1920, rồi chọn cửa sổ live làm nguồn hình. Nếu cửa sổ có lề tối, căn nguồn vào phần trang sổ.

Hai cửa sổ cần dùng cùng hồ sơ trình duyệt và cùng địa chỉ máy chủ. Bản vẽ gần nhất được lưu trong trình duyệt để hai cửa sổ đồng bộ và khôi phục khi tải lại. **Xóa bảng** xóa bản vẽ hiện tại.

## Bật tạo tranh từ bình luận

Sao chép tệp cấu hình mẫu rồi điền các giá trị cần thiết trong `.env.local`.

```bash
cp .env.example .env.local
```

| Biến | Công dụng |
| --- | --- |
| `IMAGE_PROVIDER` | `gemini` mặc định. Đặt `openai` nếu dùng OpenAI tạo ảnh. |
| `GEMINI_API_KEY` | API key từ [Google AI Studio](https://aistudio.google.com/api-keys). Dùng để diễn giải bình luận và gọi model tạo ảnh khi chọn Gemini. Project cần quyền sử dụng model tạo ảnh, thường qua [Gemini API Billing](https://ai.google.dev/gemini-api/docs/billing). |
| `OPENAI_API_KEY` | API key khi dùng OpenAI để tạo ảnh. |
| `GEMINI_IDEA_MODEL`, `GEMINI_IMAGE_MODEL`, `OPENAI_IMAGE_MODEL` | Biến tùy chọn để chọn model. Xem giá trị mặc định trong [cấu hình mẫu](.env.example). |
| `GENERATION_LIMIT_PER_MINUTE`, `GENERATION_DAILY_LIMIT` | Mặc định 3 lượt/phút mỗi client và 50 lượt/ngày UTC mỗi tiến trình. |

Khởi động lại server sau khi đổi cấu hình. Giữ API key ở phía server. `.env.local` thuộc danh sách loại trừ của Git.

## Vẽ và chia sẻ

- **Từ bình luận**. Nhập một câu ngắn, chọn thời lượng 12, 20 hoặc 35 giây, rồi bấm **Vẽ trên màn hình live**.
- **Từ ảnh**. Chọn JPG, PNG hoặc WebP tối đa 4 MB. Gửi ảnh riêng hoặc nhập “Vẽ ảnh đính kèm” để giữ cảnh gốc và cách điệu cho vui. Thêm mô tả nếu muốn thay đổi một chi tiết. Ảnh được gửi đến nhà cung cấp tạo ảnh cùng yêu cầu.
- **Xuất PNG**. Bấm **Xuất ảnh & tạo link**. File có tranh trên nền kem trơn, không có trang sổ hay cây bút. App tải file lên [tmpfiles.org](https://tmpfiles.org/api) để tạo link công khai trong 48 giờ. Nếu dịch vụ không trả link, trình duyệt tải PNG xuống máy.

Với bình luận văn bản và key Gemini, app thử diễn giải tình huống thành một trò đùa bằng hình trước khi gọi model tạo ảnh. Nếu bước diễn giải không trả về kết quả, app dùng mô tả gốc. Yêu cầu vẽ lại ảnh nguyên cảnh bỏ qua bước diễn giải. Máy chủ tách nét và màu bằng Sharp. Trình duyệt phát hoạt ảnh nét bút trước, rồi tô màu theo từng vùng. Hoạt ảnh và xuất PNG không gọi thêm model.

## Cấu trúc dự án

| Đường dẫn | Vai trò |
| --- | --- |
| [app/page.tsx](app/page.tsx) | Bảng điều khiển, ảnh tham chiếu và chia sẻ PNG. |
| [app/live](app/live/) | Màn hình live 9:16 và hoạt ảnh vẽ. |
| [app/api/draw](app/api/draw/) | Nhận yêu cầu, gọi model và trả các lớp tranh. |
| [app/api/export](app/api/export/) | Ghép PNG và tạo link chia sẻ. |
| [lib/trace-image.ts](lib/trace-image.ts) | Tách nét mực và lớp màu từ ảnh. |
| [scripts/benchmark.ts](scripts/benchmark.ts) | So sánh ảnh tĩnh từ Gemini và OpenAI. |

## Kiểm tra và chạy bản production

```bash
npm run typecheck
npm run build
npm run start
```

Ứng dụng cần Next.js với Node.js runtime vì các API xử lý ảnh ở phía server. Bộ đếm lượt tạo ảnh nằm trong bộ nhớ từng tiến trình và đặt lại khi khởi động lại. Khi chạy ngoài Vercel, các yêu cầu dùng chung giới hạn theo client. Cấu hình thử nghiệm hiện tại phù hợp với một máy do người phát điều khiển.

### Benchmark ảnh tĩnh

```bash
npm run benchmark
npm run benchmark -- --run --limit 1
npm run benchmark -- --run
```

Lệnh đầu liệt kê 20 cảnh mà không gọi API. Hai lệnh sau gọi API tính phí, tương ứng 2 và 40 yêu cầu với cấu hình mặc định gồm hai nhà cung cấp. Thêm `--provider gemini` hoặc `--provider openai` để thử một nhà cung cấp. Ảnh, độ trễ và bảng chấm điểm được ghi vào `benchmark-results/`.

## Giấy phép

Mã nguồn dùng [MIT License](LICENSE). Font Patrick Hand dùng [SIL Open Font License](public/fonts/patrick-hand-OFL.txt). Hình quà thuộc TikTok, lấy từ catalog Czatbox TT ([Rose](https://czatboxtt.com/en/prezenty-tiktok/5655-rose/), [Heart](https://czatboxtt.com/en/prezenty-tiktok/6247-heart/), [TikTok](https://czatboxtt.com/en/prezenty-tiktok/5269-tiktok/), [Ice Cream Cone](https://czatboxtt.com/en/prezenty-tiktok/5827-ice-cream-cone/), [GG](https://czatboxtt.com/en/prezenty-tiktok/6064-gg/), [Perfume](https://czatboxtt.com/en/prezenty-tiktok/5658-perfume/), [Doughnut](https://czatboxtt.com/en/prezenty-tiktok/5879-doughnut/), [Paper Crane](https://czatboxtt.com/en/prezenty-tiktok/5659-paper-crane/), [Cap](https://czatboxtt.com/en/prezenty-tiktok/6104-cap/), [Hand Heart](https://czatboxtt.com/en/prezenty-tiktok/5660-hand-heart/), [Flowers](https://czatboxtt.com/en/prezenty-tiktok/5737-flowers/)).
