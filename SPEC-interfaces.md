# Stillmix · giao tiếp giữa NSH, dịch vụ và MCP

## Dự án trên máy

Mỗi tiến trình chỉ mở một thư mục đã chọn. Dùng thư mục riêng trên ổ đĩa cục bộ có hỗ trợ khóa file và hard link. Không chia sẻ quyền ghi thư mục với người khác hoặc đổi tên thư mục khi đang sử dụng. API không nhận đường dẫn tùy ý. Không có cloud sync hay cơ chế hợp nhất chỉnh sửa ngoại tuyến.

- `project.json`: `{"revision":0,"project":{…}}`. Lần đầu mở bằng app sẽ tạo bản mẫu Afterglow, trừ khi chỉ định `--new-empty` cho thư mục chưa có dự án. Nếu dữ liệu đã tồn tại nhưng sai, dừng thay vì ghi đè. File cấu hình giới hạn 256 KiB.
- `Inputs/`: WAV PCM nguyên 44,1/48/96 kHz, 16/24/32 bit, mono hoặc stereo. Chỉ liệt kê tối đa 256 tên tệp .wav trực tiếp, không link, không thư mục ẩn. Import sẽ kiểm tra định dạng. Mặc định WAV vào ở đầu; đặt thời điểm khác sẽ lùi đoạn WAV bằng im lặng và chỉ phát phần nằm trong thời lượng bản phối. WAV được chuyển về 48 kHz khi cần. Không đổi tốc độ phát hoặc ghi vào file nguồn. Gỡ track không xóa WAV.
- `Previews/`, `Exports/`: mỗi lần dựng thành công tạo WAV mới 48 kHz, 24 bit, stereo. Bản nghe thử HTTP chỉ dành cho một phiên và được dọn khi đổi mix/thay bản nghe/đóng dịch vụ bình thường. File xuất và file do MCP tạo vẫn được giữ. Đóng bình thường dừng công việc dựng đang chạy ở điểm kiểm tra theo block và dọn đúng tệp tạm của lượt đó, không thay nguồn hay tệp xuất đã công bố. Tắt cưỡng bức có thể để lại tệp tạm.
- `.stillmix.lock` và `.render.lock`: tách khóa ghi ngắn và khóa dựng. UI và MCP dùng chung khóa. Không tự sửa JSON khi app đang chạy. Ghi tham số bằng file tạm, fsync rồi thay thế nguyên tử. Dựng bằng snapshot; so lại phiên bản, thông số và thuộc tính file nguồn trước khi công bố bằng hard link không ghi đè. Đây là kiểm tra thay đổi theo metadata, không băm hết âm thanh.

`project`: `name`, `bpm` (số nguyên 60–200), `bars` (số nguyên 1–64), `masterDb` (−60…12), `masterComp` (boolean tùy chọn, mặc định tắt), `tracks` (0–16; phải có ít nhất một track để dựng). Thời lượng = 240 × bars / bpm giây, làm tròn đến sample. Mỗi track có `id`, `name`, `instrument` (guitar/piano/drums/bass/wav), `gainDb` −60…12, `pan` −1…1, `lowDb`, `highDb` −12…12, `send` 0…1, `mute`, `solo` boolean. Chỉ stem WAV có `file` tương đối `Inputs/<tên>.wav` và có thể có `startFrame` (số nguyên 0…12.287.999, tính theo trục thời gian 48 kHz; 0 là mặc định và không lưu trường). Ví dụ 24.000 đặt clip ở 0,5 giây. Đổi BPM/số ô nhịp không dời clip; đoạn nằm ngoài cuối bản phối không xuất hiện trong WAV, nhưng vị trí đã đặt vẫn được giữ. WAV cũng nhận `fadeInFrames` và `fadeOutFrames` (số nguyên 0…48.000 trên trục 48 kHz, mặc định 0 và không lưu trường). Fade tuyến tính trên biên độ, áp dụng sau chuyển tần số và trước EQ/vang, trong phần WAV thực sự nằm trong bản phối. Nếu khoảng mờ dài hơn đoạn nghe được, giới hạn theo độ dài đoạn; nếu hai khoảng chồng nhau thì nhân hai hệ số. Một khoảng mờ dài đúng một khung làm khung đó im lặng. Đuôi EQ/vang có thể còn sau đoạn khô; không áp dụng giới hạn true-peak. `master` là ID dành cho mix bus.

Với WAV, `trimInFrame` và `trimOutFrame` là mốc đầu và mốc cuối không bao gồm trên trục 48 kHz của **tệp nguồn**, không phải vị trí trên bản phối. Cả hai là số nguyên 0…8.640.000 (180 giây); giá trị 0 được lược bỏ khi lưu. Mốc cuối bằng 0 có nghĩa là hết nguồn. Nếu mốc cuối được đặt, nó phải sau mốc đầu và trong tệp. Khi rút ngắn một WAV đã nhập từ bên ngoài, đoạn không còn dữ liệu không phát; chỉnh sửa cũ không tự mất. `startFrame` vẫn chỉ vị trí clip trên bản phối. Cắt clip phục vụ chỉnh sửa không phá nguồn, không phải cách xóa nội dung nhạy cảm khỏi tệp gốc.

## HTTP cục bộ chỉ cho giao diện

Launcher gọi `python3 -B -m service.httpd --project-dir <thư-mục> --port 0` với biến môi trường `STILLMIX_TOKEN` (32 byte ngẫu nhiên dạng 64 ký tự hex thường). Đọc đúng một dòng JSON `{"port":…}` trên stdout rồi tạo cấu hình phiên tạm. Bind duy nhất `127.0.0.1`. Không lưu token hoặc URL nghe thử vào mã nguồn, log hay cấu hình MCP.

Tất cả endpoint `/api/` cần header `X-Stillmix` đúng token; POST cần `Content-Type: application/json` và `Content-Length` ≤16 KiB. Không có CORS hay truy cập từ origin web khác. Trả HTTP 200 và trạng thái mới khi thành công; lỗi `{"error":"…"}`. 409: đọc lại và đối chiếu bản hiện tại trước khi thực hiện tiếp. Không lặp tự động một thay đổi cũ.

| Lệnh | Body ví dụ |
|---|---|
| `GET /api/state` | Không có |
| `POST /api/mix` | `{"revision":0,"trackId":"piano","changes":{"pan":0.2,"send":0.1}}` |
| `POST /api/mix` | `{"revision":1,"trackId":"master","changes":{"masterDb":-6,"masterComp":true,"bpm":90,"bars":4}}` |
| `POST /api/mix` | `{"revision":2,"trackId":"<id-stem>","changes":{"startFrame":24000}}` |
| `POST /api/mix` | `{"revision":3,"trackId":"<id-stem>","changes":{"fadeInFrames":480,"fadeOutFrames":960}}` (mờ đầu 10 ms, mờ cuối 20 ms) |
| `POST /api/mix` | `{"revision":4,"trackId":"<id-stem>","changes":{"trimInFrame":9600,"trimOutFrame":14400}}` (giữ 0,2 đến trước 0,3 giây của nguồn) |
| `POST /api/mix` | `{"revision":5,"trackId":"<id-kênh>","changes":{"name":"Đàn đệm"}}` (chỉ phiên ứng dụng có xác thực, đổi tên hiển thị, không đổi tên tệp) |
| `POST /api/import` | `{"revision":2,"name":"Take 1.wav"}`, chọn từ `inputs` |
| `POST /api/import-batch` | `{"revision":2,"names":["Piano.wav","Guitar.wav"]}`, theo thứ tự lựa chọn, chỉ tệp trực tiếp trong `inputs` |
| `POST /api/remove` | `{"revision":3,"trackId":"<id-stem>"}`, không xóa file hay nhạc cụ mẫu |
| `POST /api/preview`, `POST /api/export` | `{"revision":4}` |
| `POST /api/measure` | `{"revision":4,"exportId":"<mã của lần xuất hiện tại>"}` |

Nếu một WAV đã chọn không qua kiểm tra định dạng trước khi ghi, nhánh nhập nhóm trả 400 với {"error":"…","code":"invalid-import-wav","filename":"Take 1.wav"}. Tên là basename trực tiếp trong Inputs; giao diện đối chiếu với nhóm đã gửi, chỉ hiện gợi ý trong màn nhập và không hiển thị nội dung lỗi thô. Chưa có kênh nào được thêm. Các phản hồi khác và nhập một tệp giữ nguyên.

Đổi tên hiển thị chỉ chấp nhận đúng trường `changes.name` đứng riêng, 1–96 ký tự Unicode in được, không rỗng/toàn khoảng trắng, và `trackId` của kênh tồn tại (không phải master). Có thể trùng tên, giữ ID/tệp/đường tín hiệu. Không thay revision hoặc thu hồi receipt khi tên không đổi. Đổi thật tăng revision một lần, thu hồi xác nhận preview/master hiện hành như chỉnh mix, giữ WAV nguồn và master đã xuất. Mọi cơ chế xác thực và giới hạn HTTP hiện có giữ nguyên; không có trường yêu cầu nào cấp quyền. MCP `set_mix` không nhận `name` ở bất kỳ cấu hình quyền nào.

`masterComp` bật hoặc tắt bộ nén động cho toàn bộ bản phối stereo. Cả `POST /api/mix` và `set_mix` của MCP (khi có `--allow-edits`) chỉ nhận `true` hoặc `false` với `trackId: "master"`, không nhận số 0/1 hay chuỗi. Thiếu trường này nghĩa là tắt; khi tắt không lưu trường. Đặt lại giá trị hiện tại với đúng `revision` không ghi dự án, tăng phiên bản hay làm mất bản nghe thử. Bật hoặc tắt thực sự làm hết hiệu lực bản nghe thử trước đó.

Nhập nhiều dùng đúng một lần lưu và một revision mới. Tệp lỗi, bị thay đổi giữa lúc kiểm tra, lựa chọn trùng/đã liên kết hoặc vượt 16 kênh thì không có track nào được thêm; bản nghe thử còn hợp lệ được giữ. Không nhận đường dẫn ngoài `Inputs/`, không chép hoặc sửa WAV. Chỉ lệnh trong giao diện, không mở quyền nhập qua MCP. Nếu không nhận được phản hồi, giao diện không gửi lại. Khi GET có trạng thái đáng tin của cùng dự án, có đủ nguồn trực tiếp trong Inputs và mỗi nguồn có kênh riêng thì chỉ báo các tệp hiện đã có trong dự án. Không xem đó là xác nhận giao dịch trước. Thay toàn bộ kênh cũ làm mất căn cứ đối chiếu, không khóa một trạng thái hợp lệ của cùng dự án. Hủy nhóm dừng đối chiếu, không hủy giao dịch đã gửi; nếu đọc trước đó bị từ chối, làm mới trước khi ghi tiếp.

Trạng thái: `revision`, `project`, `inputs: string[]`, `job: {state, kind, message}`, `previewUrl`, `exportPath`, `report`, `measurementAvailable`, `exportId`, `measurement`. URL, đường dẫn xuất, báo cáo, mã bản xuất và kết quả đo có thể là null. `job.state` là idle, running, done hoặc error; `job.kind` là null, preview, export hoặc measure. POST dựng chỉ **khởi động** công việc. Đọc lại trạng thái trong lúc running; chỉ coi thành công khi done đúng loại và đúng revision. Nếu mất phản hồi của Xuất WAV toàn bài, giao diện đọc một trạng thái hợp lệ của cùng phiên, bản phối và bản nghe thử. Chỉ báo có WAV mới nếu thấy công việc xuất đã hoàn tất và có mã/đường dẫn mới của bản phối đó; không xác nhận giao dịch cũ bằng suy đoán và không tự gửi lại. Phát dùng NSH AudioPlayer, không phải lệnh shell. `GET` và `HEAD` trên URL đầy đủ hỗ trợ một byte range (206 hoặc 416). Token trong URL chỉ mở bản nghe thử đó, không cấp quyền API. Sau chỉnh sửa, bản nghe thử cũ hết hiệu lực; xuất cùng revision không làm mất bản nghe thử. Nếu người dùng bấm Xuất mà bản nghe thử của chính phiên đó vẫn thuộc cùng thông số, revision và nhận dạng mọi nguồn, dịch vụ có thể sao chép WAV đã dựng vào tệp xuất độc lập. Chỉ công bố sau khi kiểm danh tính tệp, SHA-256, khóa dựng và đối chiếu lại nguồn; không dùng tệp từng phiên khác hoặc tự xuất. Nếu bản nghe thử không còn hợp lệ, dựng mới với dữ liệu hiện hành hoặc trả xung đột nếu bản yêu cầu đã cũ. MCP vẫn dựng từ dự án, không sao chép bản nghe thử của giao diện. Kiểm tra chỗ trống trước khi dựng: 16 byte cho mỗi khung tạm và 6 byte mỗi khung WAV + 44 byte đầu tệp. Nếu hai thư mục ở cùng ổ, cộng hai khoản; nếu sao chép bản nghe hợp lệ thì chỉ tính WAV. Chừa 8 MiB mỗi ổ. Kiểm tra không giữ chỗ độc quyền; nếu dung lượng đổi giữa lúc dựng, vẫn hủy tệp dở và không ghi đè tệp cũ. Khi lỗi I/O của Xuất WAV toàn bài chỉ ra đúng thư mục Exports/ của dự án, dịch vụ trả lời khuyên về quyền ghi, dung lượng hoặc tệp trùng tên mà không hiện đường dẫn riêng. Lỗi nguồn và lỗi không rõ đích không bị gán nhầm cho Exports/.

`report` gồm `frames, duration, sampleRate, channels, bits, prePeakDb, peakDb, overSamples, clippedSamples, reductionDb, peaks, tracks`. `prePeakDb` và `overSamples` đo sau bước nén nếu bật, trước bước bảo vệ đỉnh mẫu; `clippedSamples` tính sau xử lý. `peakDb` tính sample peak dBFS, null khi im lặng, không phải LUFS hay true peak. `peaks` là 96 đỉnh theo dải thời gian của đầu ra. Mỗi track có `id, active, peakDb, sourceFrames, trimmedFrames, paddedFrames`. Track WAV đã chuyển tần số có thêm `sourceSampleRate` và `convertedFrames`; số khung nguồn vẫn tính theo tần số gốc, còn số khung bù/cắt tính ở 48 kHz. Với WAV có vị trí khác 0, báo cáo thêm `startFrame` và `placedFrames` là số khung nguồn sau chuyển tần số nằm trong bản phối. `paddedFrames` tính cả khoảng im lặng trước mốc vào và sau khi hết nguồn; các hiệu ứng vẫn có thể kéo dài vào phần đệm. Khi có yêu cầu mờ khác 0, báo cáo ghi `fadeInFrames` và/hoặc `fadeOutFrames` đã giới hạn theo độ dài đoạn WAV nằm trong bài, kể cả khi clip bị tắt tiếng.

Chỉ khi bật nén, báo cáo có thêm `masterCompReductionDb`: mức giảm lớn nhất do bộ nén trong suốt bản phối (dB không âm, có thể là 0). `reductionDb` vẫn là mức giảm cố định cho toàn bản để bảo vệ đỉnh mẫu. Hai số không thay thế nhau và không phải số đo true peak. Cả hai được giữ nguyên khi xuất từ bản nghe thử còn hợp lệ. Đây là các trường chỉ đọc, không phải tham số chỉnh.

## Cảnh báo đuôi clip trước khi dựng

Trạng thái HTTP có thể kèm `preflightTails: [{id, frames}]`, theo thứ tự track. `frames` là số khung 48 kHz ở cuối phần WAV được chọn vượt ra ngoài bản phối. Mảng rỗng nghĩa là không có track đang hoạt động bị tràn **một phần**. Thiếu trường nghĩa là chưa xác minh được, không phải đã kiểm tra và không có vấn đề. Khi đã có báo cáo dựng còn hiệu lực, dùng báo cáo thay cho cảnh báo dự tính, không hiển thị cả hai.

- Chỉ xét WAV được bật theo mute/solo. Độ dài nguồn quy đổi là `ceil(sourceFrames × 48000 / sourceRate)`. Áp dụng hai mốc cắt trong phạm vi nguồn rồi so sánh với số khung từ vị trí vào đến cuối bản phối. Chỉ cảnh báo khi còn ít nhất một khung trong bài và ít nhất một khung nằm ngoài. Không tính phần cố ý cắt, đuôi hiệu ứng hay clip nằm hoàn toàn ngoài bài. Không suy ra phần dư có tiếng hay không.
- Dịch vụ chỉ đọc phần đầu RIFF của WAV đã liên kết trong `Inputs/`, không đọc trước mẫu PCM và không theo liên kết tệp. Bộ đọc tìm tối đa 256 khối. Trong phiên, lưu tối đa 16 độ dài hoặc trạng thái chưa biết theo tên tệp, thiết bị, inode, kích thước, mtime và ctime. Khi nguồn không đổi, không mở lại WAV để kiểm tra đuôi. Sau lần đọc mới, đối chiếu lại dự án và nguồn; bỏ kết quả nếu có thay đổi. Đổi WAV bên ngoài ứng dụng có thể đổi cảnh báo mà không tăng `revision`, nên so sánh trường này cả khi phiên bản giữ nguyên.
- Không thêm endpoint, quyền MCP hay trường lưu trong dự án hoặc `report`. Cảnh báo không sửa nguồn hoặc chặn xuất. Xem [kiểm thử dịch vụ](tests/service_preflight_test.py).

## Đo bản xuất ngay trong ứng dụng

Chỉ bấm **Đo** khi muốn kiểm tra WAV đã xuất. Không đo tự động, cài FFmpeg, chỉnh âm lượng, phát tệp hoặc gửi âm thanh ra ngoài. Đây là thao tác đọc của giao diện; không thêm quyền hay công cụ MCP.

- `measurementAvailable` là cờ phát hiện FFmpeg cục bộ khi mở phiên, không phải kết luận rằng bản FFmpeg đó hỗ trợ phép đo. Chỉ kiểm tra các vị trí đang có trong PATH và được công cụ CLI cho phép. Không khởi chạy FFmpeg khi dò.
- `exportId` là mã ngẫu nhiên 32 ký tự hex thường của **lần xuất thành công mới nhất trong phiên**, hoặc null. Không dùng mã này thay header xác thực. Chỉ nhận đúng `revision` và `exportId`; không nhận đường dẫn, URL, lệnh, bộ lọc hay cả tệp xuất cũ có cùng revision. Mã hoặc phiên bản đã hết hiệu lực trả 409.
- `job.kind` có thêm `measure`, dùng chung một lượt xử lý với dựng thử và xuất. Đọc lại `/api/state` cho đến khi xong. Chỉ dùng `measurement` khi mã trùng `exportId` hiện tại. Trường này là null khi chưa đo, đang đo, đo lỗi hoặc đổi bản xuất/dự án. Đo được thì có dạng `{"exportId":"…","integratedLufs":-18.7,"truePeakDbtp":-3.6}`. Hai số có thể null độc lập; không thay bằng 0. Đo không sửa `report`, tệp WAV hoặc bản nghe thử. Nếu thất bại, chỉ thử lại khi người dùng yêu cầu.

Dịch vụ đối chiếu bản xuất với lần công bố tệp và trạng thái dự án, kiểm tra nhận dạng tệp khi mở và khi hoàn tất, SHA-256 và phần đầu RIFF 44 byte. Chỉ đọc WAV stereo PCM24 48 kHz dài tối đa 256 giây (73.728.044 byte). FFmpeg chỉ nhận phần PCM qua stdin, không nhận tên tệp. Giới hạn đo 15 giây, nhật ký tối đa 64 KiB, không trả nhật ký cho ứng dụng. Đóng phiên bình thường dừng tiến trình đo. Nếu tệp hoặc dự án thay đổi, không công bố kết quả cũ.

LUFS tích hợp dùng toàn bộ PCM không đệm. Nhánh true peak riêng thêm 256 khung im lặng ở mỗi đầu để đo sát biên, không đổi dữ liệu WAV. Chỉ đọc tổng kết đúng tên nhánh. Với tệp dưới 400 ms hoặc mức tích hợp không vượt ngưỡng −70 LUFS, không báo LUFS hữu hạn. Khi im lặng hoàn toàn, cả hai trường đều null. Nếu ước tính dBTP thấp hơn đỉnh mẫu đã lưu, kể cả do làm tròn 0,1 dB, hiển thị chưa xác minh. Không suy ra dBTP từ `report.peakDb` (dBFS), không coi số 0,0 dBTP là kết luận an toàn. Kết quả chỉ để tham khảo, không phải chứng nhận hay bộ giới hạn đỉnh.

Kiểm thử bổ sung bằng FFmpeg tại chỗ: `STILLMIX_CHECK_TRUE_PEAK=1 python3 -B -m unittest discover -s tests -p 'service_meter_test.py' -v`. Bài kiểm tạo dữ liệu tổng hợp, không phát âm thanh.

## MCP

[Hướng dẫn cài đặt, quyền và skill](agent/README.md). JSON-RPC stdio UTF-8, một dòng ≤64 KiB mỗi thông điệp. `initialize` → `notifications/initialized` → `tools/list`, `tools/call`; hỗ trợ `ping`. Mặc định chỉ `inspect_project`. MCP không mở socket và không đọc URL phiên. Chỉ UI có quyền thêm/gỡ stem và đổi tên hiển thị kênh. Hai giao diện gọi chung Store và cùng bộ trộn offline; MCP không điều khiển phát trên thiết bị.

Kiểm tra Linux: [test dịch vụ](tests/service_test.py) và [luồng desktop](tests/check-desktop-bridge.py). Chưa xác nhận phần cứng Mac, phát NSH thực, hệ thống file ngoài ổ cục bộ hay tương thích mọi client MCP.

## Đối chiếu hai bộ lọc chuyển tần số

`STILLMIX_NUMPY=1` là biến môi trường đặt trước khi khởi chạy **từng tiến trình**, không phải tham số của dự án, HTTP hoặc MCP. Phiên giao diện không tự bật tùy chọn này cho máy chủ MCP chạy riêng. Nếu dùng `python3 -IB` cho MCP, thư viện chỉ cài trong thư mục user-site có thể không khả dụng; giữ chế độ cô lập và dùng bộ lọc chuẩn khi cần. Bật tăng tốc không cấp thêm công cụ, quyền ghi hay quyền truy cập mạng.

Thử trên môi trường đã có NumPy, từ gốc mã nguồn:

```sh
STILLMIX_NUMPY=1 python3 -B tests/service_fir_bridge.py --rounds 3
```

[Bài kiểm](tests/service_fir_bridge.py) dùng WAV stereo tổng hợp 44,1 và 96 kHz, một stem ngắn cần bù im lặng, một stem dài cần cắt. Bản phối dài 1,2 giây. Cùng một dự án được mở lại với ba cấu hình: mặc định, bật NumPy, bật nhưng chạy Python `-S` để mô phỏng thiếu thư viện. Mỗi lượt gọi HTTP có xác thực để dựng thử và xuất WAV, rồi xuất bằng MCP stdio chỉ cấp quyền dựng. So sánh SHA-256 của toàn bộ WAV và báo cáo giữa các lượt, kiểm tra file nguồn không đổi, yêu cầu thiếu token bị từ chối và MCP mặc định không thể sửa hay xuất. Báo cáo chứa ID ngẫu nhiên của stem nên chỉ so sánh trong cùng dự án.

**Số đo tham khảo trên cloud Linux (Python 3.12.16, NumPy 2.3.5).** Trung vị 3 lượt, đo từ khi gửi lệnh HTTP đến lúc nhận trạng thái hoàn tất, thăm dò mỗi 20 ms. Lần nghe thử là lần dựng đầu của dịch vụ mới; lần xuất dùng lại dịch vụ đã nạp thư viện. Không cộng thời gian mở ứng dụng, tải WAV về hay gọi MCP.

| Chế độ | Dựng thử lần đầu | Xuất tiếp theo |
|---|---:|---:|
| Python mặc định | 2,891 s | 1,983 s |
| Bật NumPy | 1,189 s | 0,416 s |
| Bật nhưng thiếu NumPy | 2,065 s | 2,718 s |

Trong 9 lượt, 27 tệp WAV đầu ra (nghe thử HTTP, xuất HTTP và xuất MCP) giống từng byte; các báo cáo cũng khớp. Mã SHA-256 của WAV thử: `6b02971edc6d64bee0c11b8a69abdffdab982a24b3500d9612172e817d01bcb2`. Hai hàng không dùng NumPy đều chạy bộ lọc chuẩn; độ chênh cho thấy ảnh hưởng của tải máy. Đây không phải đảm bảo tốc độ hay độ trễ phát trên Mac, cũng không chứng minh đồng nhất từng byte ở mọi thư viện và dữ liệu đầu vào.
