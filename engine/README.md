# Bộ trộn Stillmix: hợp đồng dữ liệu và cách đo

Đây là bộ dựng **offline** mặc định chỉ dùng thư viện chuẩn Python, không phải audio callback của macOS. Khi thay đổi mix, cần dựng lại bản nghe thử. Không ghi đè nguồn âm thanh, không tải mẫu nhạc, không gửi dữ liệu ra ngoài.

## Chạy từ thư mục dự án

```sh
python3 -B -m unittest discover -s tests -p 'engine*test*.py' -v
python3 -B - <<'PY'
from engine import demo_project, render
song = demo_project()
report = render(song, "Afterglow.wav")
print(report)
PY
```

Nếu đích đã tồn tại, chọn tên khác. Mặc định Afterglow dài 10 giây, 4 ô nhịp 4/4 ở 96 BPM. Guitar dùng mô hình dây gảy; piano và bass ghép các thành phần dao động; trống kết hợp dao động và nhiễu có seed cố định. Đây là âm thanh tổng hợp để kiểm tra đường tín hiệu chứ không phải thu nhạc cụ thật.

## Giao diện Python

- `demo_project()` trả dự án mới; `validate_project(project)` kiểm cấu trúc và trả bản sao đã điền mặc định, không mở tệp.
- `inspect_wav(relative_file, asset_root=folder)` kiểm RIFF PCM ở 44,1 / 48 / 96 kHz, 1 hoặc 2 kênh, số nguyên 16/24/32 bit. Chấp nhận WAVE_FORMAT_EXTENSIBLE tương ứng. Không nhận float, MP3 hoặc sample rate khác. Thông tin trả về giữ nguyên tần số và số frame trong tệp gốc. Từ chối đường dẫn không hợp lệ, symlink và tệp không phải regular file.
- `render(project, output, asset_root=folder)` kiểm các nguồn, kể cả nguồn mute, rồi tạo **mới** tệp WAV stereo 48 kHz PCM24. Trình gọi chọn đích tin cậy và chịu trách nhiệm giới hạn thư mục đích. Tạo tệp tạm cùng thư mục và dùng hard link để không ghi đè tệp xuất hiện trong khi dựng. Hệ thống tệp cần hỗ trợ hard link. Lỗi đầu vào hoặc I/O làm dừng dựng.
- Số track 1–16. Nhạc cụ: `guitar`, `piano`, `drums`, `bass`, `wav`. Track WAV có `file` tương đối, ví dụ `Inputs/Guitar.wav`. Tất cả bắt đầu tại 0; thời lượng đầu ra bằng `round(48000 × 240 × bars / bpm)` frame. `bars` 1–16; `bpm` 60–200, đều là số nguyên. Tệp dài bị cắt ở đích, tệp ngắn được đệm 0. Thay BPM **không** time-stretch WAV. Không nối thêm đuôi hiệu ứng sau điểm kết thúc.
- `mute` ưu tiên hơn `solo`. Khi bất kỳ solo nào bật, chỉ track solo không bị mute mới phát. `gainDb`, `masterDb` từ −60 đến +12 dB. `pan` từ −1 đến +1, mono dùng equal-power; stereo chỉ giảm kênh đối diện. `lowDb` và `highDb` từ −12 đến +12 dB điều chỉnh shelf bậc một ở 180 Hz và 4,2 kHz. `send` 0–1 gửi tín hiệu sau fader vào ba đường trễ phản hồi stereo; nếu muốn một kênh im tuyệt đối khi pan hết cỡ, đặt send = 0.
- Tín hiệu được cộng bằng float64 theo khối 8.192 frame, tín hiệu tổng được giữ trong tệp tạm (49.152.000 byte cho 64 giây, tối đa 196.608.000 byte cho 256 giây). Đo sample peak rồi chỉ giảm gain chung khi đỉnh vượt −1 dBFS. Phương pháp này giữ tương quan động, **không** đo true peak, không phải limiter hay chuẩn hóa LUFS. Lượng tử hóa cuối dùng dither TPDF có seed cố định; số 0 tuyệt đối vẫn là 0.
- Báo cáo: `prePeakDb` sau master trước bảo vệ; `overSamples` đếm từng mẫu kênh trước bảo vệ có biên độ tuyệt đối > 1; `reductionDb` là số dB giảm; `clippedSamples` đếm mẫu phải chặn khi lượng tử; `peakDb` đo trên PCM cuối. Giá trị dB của im lặng là `null`. `peaks` gồm 96 đỉnh hai kênh theo thời gian, biên độ 0–1. `tracks[]` cho biết đỉnh sau EQ và pan trước hiệu ứng, cùng số frame gốc, phần cắt và đệm.

## Đổi tần số lấy mẫu về 48 kHz

- Nguồn 48 kHz đi thẳng qua đường đọc cũ. Nguồn 44,1 và 96 kHz chỉ đổi khi dựng, không tạo bản sao trung gian của cả nguồn. Bộ lọc FIR sinc cửa sổ Kaiser dài 209 hệ số dùng tối đa 160 pha, cùng một pha cho hai kênh. Tính thời điểm bằng tỉ lệ nguyên 147/160 hoặc 2/1, không đặt lại pha ở ranh giới khối. Tín hiệu ngoài hai đầu được coi như 0. Bộ đọc không lấy mẫu nào sau thời lượng dự án. Cạnh của tín hiệu cắt đột ngột vẫn có thể xuất hiện dao động ngắn do bộ lọc.
- `tracks[].sourceFrames` luôn tính theo tệp gốc. Chỉ track WAV cần đổi tần số mới có thêm `sourceSampleRate` (Hz) và `convertedFrames` (số frame 48 kHz trước khi cắt/đệm). Công thức là `ceil(sourceFrames × 48000 / sourceSampleRate)`, đếm các thời điểm trước khi hết nguồn. `trimmedFrames` và `paddedFrames` luôn tính theo 48 kHz, không trừ trực tiếp hai đại lượng có tần số khác nhau.
- Kiểm tra tín hiệu trên PCM24 đã giải mã, bỏ 5 ms ở mỗi đầu: với tổ hợp 997 Hz và 20 kHz ở kênh trái, chênh lệch mức RMS dưới 0,00001 dB cho cả hai tần số đầu vào. Kênh phải 44,1 kHz có 55 Hz và 8,5 kHz. Với nguồn 96 kHz, tổ hợp 24,1 / 32 / 43 kHz ở kênh phải cho RMS đầu ra thấp hơn nguồn khoảng 129 dB. Các số này mô tả mẫu thử, không bảo đảm mọi tần số. Tệp và báo cáo 48 kHz của mẫu đối chiếu trùng SHA-256 với bản 0.1.0.
- Kiểm tra riêng trên mẫu dài 64 giây: `PYTHONPATH=. python3 -B tests/engine_long_probe.py`. Nguồn giả lập đơn kênh 16 bit dài 1.000 giây; mỗi lượt chỉ đọc đúng 64 giây, tạo 3.072.000 frame. Lần đọc lớn nhất là 15.260 byte ở 44,1 kHz và 32.974 byte ở 96 kHz. Đây là bài kiểm tra riêng phần chuyển đổi, không tính EQ và ghi tệp.

## Tùy chọn tăng tốc chuyển đổi

Mặc định không nạp NumPy. Nếu môi trường Python tin cậy đã có NumPy, đặt biến môi trường `STILLMIX_NUMPY=1` trước khi khởi chạy để thử tăng tốc với nguồn 44,1 và 96 kHz. Bỏ biến này để dùng lại cách tính cũ. Không cần cài gì để chạy chế độ mặc định. Nguồn 48 kHz đi thẳng, không qua bộ lọc và không nạp NumPy kể cả khi bật tùy chọn.

```sh
# Kiểm tra môi trường hiện tại với tín hiệu tự sinh, không mở file thu âm.
STILLMIX_NUMPY=1 python3 -B -c 'from engine.resample import backend_name; print([backend_name(hz) for hz in (44100, 48000, 96000)])'
# Chạy bộ kiểm thử và phép đo độc lập.
STILLMIX_NUMPY=1 python3 -B -m unittest discover -s tests -p 'engine*test*.py'
STILLMIX_NUMPY=1 python3 -B tests/engine_fir_benchmark.py
```

- `backend_name` trả về `numpy` nếu bộ lọc vượt qua phép đối chiếu khi khởi tạo, `stdlib` nếu dùng thư viện chuẩn, `native` nếu không cần đổi tần số. Tên này cho biết lựa chọn ban đầu. Nếu phép tính tăng tốc lỗi giữa chừng, khối hiện tại của cả hai kênh và các khối còn lại của track được tính lại bằng đường chuẩn.
- Các cửa sổ cùng pha được tính theo nhóm, dùng đúng 209 hệ số cũ ở dạng float64. Chỉ giữ lại hệ số giữa các lần dựng, không lưu mẫu âm thanh. Khi gần triệt tiêu hoàn toàn, tính lại từng mẫu bằng cách cũ để không làm lệch chuỗi dither khi số 0 tuyệt đối xuất hiện. Thứ tự cộng float64 có thể khác; không cam kết mọi tín hiệu và CPU sẽ cho cùng từng byte.
- Lệnh đo tạo 16 tệp stereo PCM16 khác nhau cho mỗi tần số, mỗi tệp 1,2 giây. Hai tiến trình sạch trên cùng bộ mẫu chạy mặc định và bật tùy chọn. Lượt đầu tính cả khởi động Python và nạp thư viện, lượt sau dùng lại tiến trình nhưng vẫn đọc, đổi tần số và dựng lại toàn bộ. Còn có phép so sánh chuyển từ cách cũ sang cách mới ngay trong cùng tiến trình. Bộ đo so SHA-256 của toàn bộ WAV và báo cáo JSON. Tất cả tệp thử nằm trong thư mục tạm.

### Kết quả đo trên Linux, Python 3.12

Số giây cho cùng bản phối 1,2 giây. Dấu mũi tên chỉ chế độ mặc định → bật tăng tốc. Bộ nhớ là RSS đỉnh của tiến trình sau hai lượt.

| Nguồn | Lượt đầu (s) | Lượt sau (s) | RSS (MiB) |
| --- | ---: | ---: | ---: |
| 44,1 kHz | 9,41 → 1,94 | 8,71 → 1,18 | 26,21 → 36,43 |
| 96 kHz | 9,37 → 1,57 | 9,32 → 1,10 | 25,32 → 36,32 |

Trong cùng tiến trình đã chạy đường chuẩn, bật tùy chọn rồi dựng lại mất 1,61 giây ở 44,1 kHz và 1,53 giây ở 96 kHz, tính cả lần đầu nạp NumPy. Cả ba tần số, kể cả 48 kHz, cho cùng mã băm WAV và báo cáo trong phép đo. Ở 48 kHz cả hai chế độ đều không nạp NumPy.

Đây là một lượt đo trên máy thử, không phải tốc độ cam kết trên Mac. Với nhiều nguồn cần đổi tần số, tùy chọn này tiết kiệm thời gian dựng nhưng dùng thêm khoảng 10–11 MiB bộ nhớ trong bài đo. Với nguồn 48 kHz không cần bật. Chưa đo lợi ích cho một file ngắn đơn lẻ. Đây vẫn là dựng offline, không phải hiệu ứng thời gian thực.

## Đối chiếu bản demo

Hai lần dựng liên tiếp trên cùng môi trường Linux cho dữ liệu PCM và báo cáo trùng nhau. Đo độc lập bằng ffprobe và FFmpeg trên Afterglow: 480.000 frame stereo PCM24, đúng 10 giây, −18,7 LUFS tích hợp, true peak khoảng −3,6 dBTP. Đây chỉ là số đo của bản mẫu. Bộ kiểm thử so đầu vào stereo 24 bit ở gain 0 dB với đầu ra không hiệu ứng: sai khác tối đa 1 đơn vị lượng tử sau dither. Chưa kiểm tra bằng tai trên Mac, độ trễ khi nghe trực tiếp, hoặc tương đương bit giữa các kiến trúc CPU.

```sh
ffprobe -v error -show_entries stream=codec_name,sample_rate,channels,bits_per_sample,duration_ts,duration -of json Afterglow.wav
ffmpeg -hide_banner -nostdin -i Afterglow.wav -filter:a ebur128=peak=true -f null -
```
