# Stillmix 0.1.0 · bản thử NSH

Stillmix là một bàn mix âm thanh cục bộ hướng tới macOS, tách riêng với Stillframe. Dự án có bản mẫu tổng hợp guitar, piano, trống và bass, nên có thể thử mà không cần thu âm hay tải nhạc lên. [PRD](docs/PRD.md) · [Nhật ký](docs/JOURNAL.md) · [Công việc](docs/TASKS.md)

## Thử bản phối

Bản thử nhắm **macOS 15+**, Python 3.10+ và [Native Shell của Longbridge, v0.9.0](https://github.com/longbridge/nsh/releases/tag/v0.9.0). Cần CLI `nsh` trên PATH, không phải Unix shell cùng tên. Từ thư mục mã nguồn:

```sh
bash scripts/run.command --project-dir "$HOME/Music/Stillmix/Demo"
```

Chỉ chọn một thư mục dự án bạn muốn Stillmix đọc/ghi, không chọn cả thư mục chứa tài liệu hoặc bản ghi khác. Bản thử tạo hoặc mở bản mẫu trong thư mục đó. Giao diện là NSH native, không dùng webview; bộ trộn và dự án chạy trên máy. Ứng dụng quản lý phiên dịch vụ 127.0.0.1 và giao diện đi cùng; khi đóng app, phiên dịch vụ kết thúc.

1. Chỉnh âm lượng và cân trái/phải của một track; thử mute/solo để so sánh.
2. Dựng bản nghe thử từ thiết lập hiện tại trước khi nghe. Khi chỉnh tiếp, dựng lại thay vì nghe nhầm bản cũ.
3. Xuất file master WAV 48 kHz, 24-bit, stereo vào `Exports/` trong dự án. Bản nghe thử nằm trong `Previews/`; không thay thế file nguồn.
4. Với stem ngoài, dùng một tệp **PCM WAV 48 kHz**, mono/stereo, 16/24/32-bit trong `Inputs/` của dự án đã chọn. Đây chưa phải trình nhập đa định dạng hay thu trực tiếp.

## Công cụ cho agent

Xem [skill và MCP](agent/README.md). MCP chạy stdio, giới hạn đúng một thư mục dự án và mặc định chỉ đọc. Bật quyền chỉnh hoặc xuất chỉ cho máy chủ đã được chọn; không đưa token phiên NSH vào cấu hình MCP. Để đọc tài liệu trong ứng dụng, mở mục PRD, Nhật ký hoặc Công việc. Nội dung được gom từ các tệp Markdown của dự án; cập nhật bằng `python3 scripts/sync_docs.py`.

## Kiểm thử và giới hạn

```sh
bash scripts/check.sh
```

Bộ kiểm thử bao gồm luồng desktop thử với dữ liệu tổng hợp. Kết quả Linux/headless không đồng nghĩa chạy, nghe hoặc đo độ trễ trên macOS. Đây là mã nguồn thử nghiệm, chưa phải bộ cài đã ký/notarize. Bộ trộn hiện xử lý **offline**, không phải DAW thời gian thực. Xem [danh sách công việc](docs/TASKS.md) cho waveform và chỉnh clip sâu hơn, MIDI, thu âm và kiểm thử thiết bị thật.

Bố cục tham khảo [Sweep](https://github.com/Lunarion31/Sweep); không dùng mã, tài sản hoặc thương hiệu Sweep.
