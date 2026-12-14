# Stillmix · giao tiếp giữa NSH, dịch vụ và MCP

## Dự án trên máy

Mỗi tiến trình chỉ mở một thư mục đã chọn. Dùng thư mục riêng trên ổ đĩa cục bộ có hỗ trợ khóa file và hard link. Không chia sẻ quyền ghi thư mục với người khác hoặc đổi tên thư mục khi đang sử dụng. API không nhận đường dẫn tùy ý. Không có cloud sync hay cơ chế hợp nhất chỉnh sửa ngoại tuyến.

- `project.json`: `{"revision":0,"project":{…}}`. Lần đầu mở bằng app sẽ tạo bản mẫu Afterglow. Nếu dữ liệu đã tồn tại nhưng sai, dừng thay vì ghi đè. File cấu hình giới hạn 256 KiB.
- `Inputs/`: WAV PCM nguyên 48 kHz, 16/24/32 bit, mono hoặc stereo. Chỉ liệt kê tối đa 256 tên tệp .wav trực tiếp, không link, không thư mục ẩn. Import sẽ kiểm tra định dạng; phát từ đầu, bù im lặng hoặc cắt theo thời lượng bản phối, không tự đổi sample rate. Gỡ track không xóa WAV.
- `Previews/`, `Exports/`: mỗi lần dựng thành công tạo WAV mới 48 kHz, 24 bit, stereo. Bản nghe thử HTTP chỉ dành cho một phiên và được dọn khi đổi mix/thay bản nghe/đóng dịch vụ bình thường. File xuất và file do MCP tạo vẫn được giữ. Tắt cưỡng bức có thể để lại tệp tạm.
- `.stillmix.lock` và `.render.lock`: tách khóa ghi ngắn và khóa dựng. UI và MCP dùng chung khóa. Không tự sửa JSON khi app đang chạy. Ghi tham số bằng file tạm, fsync rồi thay thế nguyên tử. Dựng bằng snapshot; so lại phiên bản, thông số và thuộc tính file nguồn trước khi công bố bằng hard link không ghi đè. Đây là kiểm tra thay đổi theo metadata, không băm hết âm thanh.

`project`: `name`, `bpm` (số nguyên 60–200), `bars` (số nguyên 1–16), `masterDb` (−60…12), `tracks` (1–16). Thời lượng = 240 × bars / bpm giây, làm tròn đến sample. Mỗi track có `id`, `name`, `instrument` (guitar/piano/drums/bass/wav), `gainDb` −60…12, `pan` −1…1, `lowDb`, `highDb` −12…12, `send` 0…1, `mute`, `solo` boolean. Chỉ stem WAV có `file` tương đối `Inputs/<tên>.wav`. `master` là ID dành cho mix bus.

## HTTP cục bộ chỉ cho giao diện

Launcher gọi `python3 -B -m service.httpd --project-dir <thư-mục> --port 0` với biến môi trường `STILLMIX_TOKEN` (32 byte ngẫu nhiên dạng 64 ký tự hex thường). Đọc đúng một dòng JSON `{"port":…}` trên stdout rồi tạo cấu hình phiên tạm. Bind duy nhất `127.0.0.1`. Không lưu token hoặc URL nghe thử vào mã nguồn, log hay cấu hình MCP.

Tất cả endpoint `/api/` cần header `X-Stillmix` đúng token; POST cần `Content-Type: application/json` và `Content-Length` ≤16 KiB. Không có CORS hay truy cập từ origin web khác. Trả HTTP 200 và trạng thái mới khi thành công; lỗi `{"error":"…"}`. 409: đọc lại và đối chiếu bản hiện tại trước khi thực hiện tiếp. Không lặp tự động một thay đổi cũ.

| Lệnh | Body ví dụ |
|---|---|
| `GET /api/state` | Không có |
| `POST /api/mix` | `{"revision":0,"trackId":"piano","changes":{"pan":0.2,"send":0.1}}` |
| `POST /api/mix` | `{"revision":1,"trackId":"master","changes":{"masterDb":-6,"bpm":90,"bars":4}}` |
| `POST /api/import` | `{"revision":2,"name":"Take 1.wav"}`, chọn từ `inputs` |
| `POST /api/remove` | `{"revision":3,"trackId":"<id-stem>"}`, không xóa file hay nhạc cụ mẫu |
| `POST /api/preview`, `POST /api/export` | `{"revision":4}` |

Trạng thái: `revision`, `project`, `inputs: string[]`, `job: {state, kind, message}`, `previewUrl`, `exportPath`, `report`. Ba trường cuối có thể là null. `job.state` là idle, running, done hoặc error; `job.kind` là null, preview hoặc export. POST dựng chỉ **khởi động** công việc. Đọc lại trạng thái trong lúc running; chỉ coi thành công khi done đúng loại và đúng revision. Phát dùng NSH AudioPlayer, không phải lệnh shell. `GET` và `HEAD` trên URL đầy đủ hỗ trợ một byte range (206 hoặc 416). Token trong URL chỉ mở bản nghe thử đó, không cấp quyền API. Sau chỉnh sửa, bản nghe thử cũ hết hiệu lực; xuất cùng revision không làm mất bản nghe thử.

`report` gồm `frames, duration, sampleRate, channels, bits, prePeakDb, peakDb, overSamples, clippedSamples, reductionDb, peaks, tracks`. `overSamples` trước giảm gain; `clippedSamples` sau xử lý. `peakDb` tính sample peak dBFS, null khi im lặng, không phải LUFS hay true peak. `peaks` là 96 đỉnh theo dải thời gian của đầu ra. Mỗi track có `id, active, peakDb, sourceFrames, trimmedFrames, paddedFrames`.

## MCP

[Hướng dẫn cài đặt, quyền và skill](agent/README.md). JSON-RPC stdio UTF-8, một dòng ≤64 KiB mỗi thông điệp. `initialize` → `notifications/initialized` → `tools/list`, `tools/call`; hỗ trợ `ping`. Mặc định chỉ `inspect_project`. MCP không mở socket và không đọc URL phiên. Chỉ UI có quyền thêm/gỡ stem. Hai giao diện gọi chung Store và cùng bộ trộn offline; MCP không điều khiển phát trên thiết bị.

Kiểm tra Linux: [test dịch vụ](tests/service_test.py) và [luồng desktop](tests/check-desktop-bridge.py). Chưa xác nhận phần cứng Mac, phát NSH thực, hệ thống file ngoài ổ cục bộ hay tương thích mọi client MCP.
