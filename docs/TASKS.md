# Stillmix · Công việc

## Đã hoàn thành trong 0.1.0
- [x] Mixer offline, dự án demo guitar/piano/trống/bass tổng hợp, WAV stereo 48 kHz/24-bit.
- [x] Giao diện NSH: chỉnh track và master, dựng bản nghe thử, waveform từ số đo, gửi lệnh playback, xuất file.
- [x] Nhập stem PCM WAV 48 kHz từ Inputs/ của dự án và gỡ track không xóa tệp nguồn.
- [x] Ba mục PRD, nhật ký và công việc trong app.
- [x] Skill, MCP stdio mặc định chỉ đọc, kiểm chỉnh/xuất với quyền tách riêng.
- [x] Kiểm Linux engine, dịch vụ, cầu nối và NSH headless.

## Tiếp theo
- [ ] Thử native macOS: mở cửa sổ, phát/seek qua thiết bị thật, thay đổi đầu ra và đóng ứng dụng.
- [ ] Hỗ trợ dự án trống không có các track demo; bố trí stem đầu tiên rõ ràng.
- [ ] Nâng nhập liệu: file picker native và chuyển sample rate 44,1/96 kHz → 48 kHz có kiểm tra.
- [ ] Cắt/đặt vị trí clip, waveform zoom và lịch sử hoàn tác không phá nguồn.
- [ ] Đo engine nghe trực tiếp và thêm MIDI/nhạc cụ, thu input, nén và giới hạn true-peak có kiểm thử.
- [ ] Build Mac trên máy sạch, ký, notarize và kiểm tra thực tế trước khi gọi là bộ cài.
