# Stillmix · Nhật ký

## 14/12/2026 · Khởi tạo
- Tách Stillmix thành dự án riêng để không làm gián đoạn Stillframe.
- Giao diện chọn NSH và tham khảo bố cục Sweep. Tự viết giao diện, không mang tài sản hay mã của Sweep vào dự án.
- Tách engine, dịch vụ/MCP và giao diện để kiểm độc lập rồi nối chung. Ưu tiên luồng làm việc thật từ bản mẫu đến tệp WAV thay vì điều khiển chỉ để minh họa.
- Mốc đầu kiểm tại cloud Linux: các điểm cần xác minh riêng là mở app, nghe trên macOS, latency thiết bị và đóng gói. Chưa khẳng định các mục đó đã đạt.

## 14/12/2026 · 0.1.0, thử tích hợp trên Linux
- Engine xuất Afterglow 10 giây: guitar, piano, trống và bass tổng hợp. WAV PCM stereo 48 kHz/24-bit. Đo độc lập bằng FFmpeg: −18,7 LUFS tích hợp, đỉnh thật khoảng −3,6 dBTP trên đúng bản mẫu. Không có mẫu bị cắt đỉnh sau bảo vệ. Đo này không chứng nhận bộ giới hạn true-peak cho mọi dự án.
- Bộ trộn có gain/pan, mute/solo, hai dải EQ và send vang. Có đệm dự phòng làm giảm gain toàn bản khi cần; không gọi nó là compressor hoặc limiter true-peak. Có kiểm null một stem PCM24 ở thiết lập trung tính và kiểm WAV đầu vào 16/24/32-bit.
- Luồng NSH headless thử kéo gain/pan, mute/solo, dựng bản nghe thử, gửi lệnh phát/tua/dừng cho Native AudioPlayer, xuất WAV thực và vô hiệu hóa bản cũ khi đổi thiết lập. Đã kiểm độc lập định dạng và các mẫu PCM trên file thật; chưa nghe qua thiết bị Mac.
- Kết quả tổng hợp: 23 kiểm thử engine/dịch vụ/staging, 3 luồng bridge/MCP thực, 9 bài NSH. MCP mặc định chỉ đọc, có cờ riêng cho chỉnh và xuất; kiểm hai chế độ qua stdio. Kiểm tra dự án dùng số revision và không thay file nguồn.
- Giao diện NSH đọc PRD, nhật ký và công việc từ Markdown đóng gói. Không dùng mã, hình, font đóng gói hay logo từ Sweep. Chưa phát hành GitHub hay ký/notarize.
