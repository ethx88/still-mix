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
- [x] 0.1.3: tạo dự án trống khi chọn rõ thư mục mới; dẫn tới thao tác thêm stem đầu tiên.
- [x] 0.1.1: chuyển WAV 44,1/96 kHz → 48 kHz đã kiểm tra trên Linux.
- [x] 0.1.2: tăng tốc đổi tần số tùy chọn khi Python đã có NumPy; giữ mặc định không cần cài thêm.
- [ ] Nhập bằng file picker native. NSH 0.9.0 có hộp thoại chọn tệp ở tầng Rust, chưa có API trực tiếp cho TSX. Giữ phương án qua Inputs/ tới khi có đường native được kiểm trên Mac. Đo chi phí dựng trên thiết bị Mac và trên bản phối ngắn trước khi cân nhắc bật tăng tốc theo mặc định.
- [x] 0.1.4: đặt vị trí bắt đầu cho clip WAV và kiểm cùng bản xuất.
- [x] 0.1.5: kiểm fade đầu/cuối WAV qua NSH, dịch vụ và tệp đã giải mã.
- [x] 0.1.6: đo đường xuất không dựng lại bản nghe thử còn khớp, kiểm sao chép độc lập và dựng mới khi đầu vào thay đổi.
- [x] 0.1.7: ghi rõ đồng hồ đỉnh mẫu dBFS, có lệnh đọc true peak tùy chọn với FFmpeg.
- [x] 0.1.8: chọn và thêm nhiều WAV cùng lúc trong Inputs/; dự án không đổi nếu một tệp trong nhóm không đạt.
- [x] 0.1.9: kiểm cắt phần đầu/cuối clip WAV không phá nguồn.
- [x] 0.1.10: kiểm đóng giữa lúc dựng WAV, giữ bản xuất cũ.
- [x] 0.1.11: kiểm dung lượng trước khi dựng WAV hoặc sao chép bản nghe thử.
- [x] 0.1.12: kiểm giới hạn 64 ô nhịp với tín hiệu ở cuối, chính xác số mẫu và biên đọc WAV.
- [x] 0.1.13: hoàn tác/làm lại chỉnh mix trong phiên; kiểm WAV khôi phục đúng từng byte và không ghi đè thay đổi từ MCP.
- [x] 0.1.14: phóng dạng sóng trái/phải từ PCM thật; kiểm đầu, cuối, tua, lỗi và tệp nghe thử hết hiệu lực.
- [x] 0.1.15: Nén nhẹ cho Master, kiểm WAV tắt nén trùng từng byte, kiểm mẫu bật nén và luồng NSH/HTTP/MCP.
- [x] 0.1.16: đo LUFS và true peak theo yêu cầu trên WAV vừa xuất; kiểm xung mép, tệp không đổi và loại kết quả cũ.
- [x] 0.1.17: phân biệt đuôi clip WAV vượt bản phối với cắt có chủ đích, kiểm thời lượng theo mẫu sau đổi tần số.
- [x] 0.1.18: ước tính trước phần đuôi clip vượt bản phối từ metadata WAV, không quét âm thanh; kiểm thay nguồn cùng revision.
- [x] 0.1.19: màn Dựng đa track mặc định, thước và playhead chung, giữ Bàn mix riêng, chọn và chỉnh kênh thật.
- [x] 0.1.20: kéo ngang WAV bằng hình xem trước cục bộ, tùy chọn bám phách và một lần Undo cho mỗi lượt kéo.
- [x] 0.1.21: cắt mép WAV trực tiếp, hoàn tác một lần cho mỗi lượt, không nhầm mép bài với mép clip.
- [x] 0.1.22: hiển thị dạng sóng PCM gốc theo yêu cầu cho clip WAV đang chọn, không quét khi chỉ tua.
- [x] 0.1.23: phóng quanh clip ngắn, dịch vùng xem và tua/cắt đúng mốc trên timeline dài.
- [x] 0.1.24: đọc dạng sóng nguồn của clip được chọn đến 40 giây bằng cực trị mẫu PCM nguyên.
- [x] 0.1.25: hiện đường fade đã áp dụng của clip WAV trên timeline, không đổi sóng nguồn.
- [x] 0.1.26: xuất đoạn đang xem từ bản nghe thử hợp lệ, giữ đúng mẫu và giữ bản xuất toàn bài.
- [x] 0.1.27: đối chiếu tối đa bốn dạng sóng đã đọc trong cùng bản nghe thử, kiểm chi phí thao tác khi tua và bỏ dữ liệu cũ khi thay WAV.
- [x] 0.1.28: tua đến đầu vùng đang xem, giữ trạng thái phát và phân biệt với Lặp cả bài. Kiểm lệnh tua và đối chiếu PCM xuất đoạn trên Linux.
- [x] 0.1.29: chọn kênh liền kề bằng ↑/↓ khi đang ở tên kênh hoặc thân clip. Kiểm cuộn dọc qua 16 kênh và giữ vùng thời gian trên NSH Web/Linux.
- [ ] Trên Mac, kiểm điều hướng bằng bàn phím và VoiceOver khi đổi kênh, gồm thông báo tên kênh và vùng thời gian sau khi thu/phóng.
- [ ] Lặp A/B trên Mac: cần trình phát có điểm đầu và cuối theo mẫu, đo sai lệch, khoảng hở và tiếng tách giữa vòng lặp trên thiết bị thật. Không dùng hẹn giờ JavaScript.
- [ ] Đo độ trễ phát, cuộn và dựng trên Mac với nhiều kênh WAV. Chưa tự động đọc hàng loạt hoặc tăng số dạng sóng giữ lại.
- [ ] Đối chiếu bằng tai trên thiết bị thật, đo độ trễ và xem xét tùy biến ngưỡng/tỉ lệ sau khi có phản hồi.
- [ ] Đo engine nghe trực tiếp và thêm MIDI/nhạc cụ, thu input, nén và giới hạn true-peak có kiểm thử.
- [ ] Build Mac trên máy sạch, ký, notarize và kiểm tra thực tế trước khi gọi là bộ cài.
- [x] 0.1.30: so PCM24 đúng dấu, đầu ra nguyên byte và RAM cho 16 stem; ghi giới hạn resample và macOS.
- [x] 0.1.31: dựng khối im lặng đúng byte và kiểm lại thông báo xuất đoạn khi nguồn thay đổi.
